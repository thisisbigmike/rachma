import { readFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { config } from "./config.ts";

export interface ChainClient {
  readonly mode: "memory" | "anchor";
  postReceiptBatch(p: { providerAuthority: string; rootHex: string; count: number; volumeMicroUsd: number }): Promise<string>;
  recordCheck(p: { providerAuthority: string; passed: boolean; evidenceHex: string }): Promise<string>;
}

/** Local dev: nothing leaves the process. Signatures are fake and prefixed `mem_`. */
export class MemoryChain implements ChainClient {
  readonly mode = "memory" as const;
  log: { kind: string; at: number; data: unknown; sig: string }[] = [];

  private push(kind: string, data: unknown) {
    const sig = `mem_${randomBytes(8).toString("hex")}`;
    this.log.push({ kind, at: Date.now(), data, sig });
    return sig;
  }
  async postReceiptBatch(p: Parameters<ChainClient["postReceiptBatch"]>[0]) {
    return this.push("post_receipts", p);
  }
  async recordCheck(p: Parameters<ChainClient["recordCheck"]>[0]) {
    return this.push("record_check", p);
  }
}

/**
 * Calls the deployed Rachma Anchor program (programs/rachma). Needs `anchor build`
 * (for the IDL) and `anchor deploy`, plus an initialized config whose verifier is the operator key.
 */
export class AnchorChain implements ChainClient {
  readonly mode = "anchor" as const;
  private constructor(
    private anchor: typeof import("@coral-xyz/anchor"),
    private program: import("@coral-xyz/anchor").Program,
    private operator: import("@solana/web3.js").Keypair,
  ) {}

  static async create(): Promise<AnchorChain> {
    const anchor = await import("@coral-xyz/anchor");
    const { Connection, Keypair } = await import("@solana/web3.js");
    const idl = JSON.parse(readFileSync(config.chain.idlPath, "utf8"));
    if (config.chain.programId) idl.address = config.chain.programId;
    const secret = Uint8Array.from(JSON.parse(readFileSync(config.chain.operatorKeypair, "utf8")) as number[]);
    const operator = Keypair.fromSecretKey(secret);
    const provider = new anchor.AnchorProvider(
      new Connection(config.chain.rpcUrl, "confirmed"),
      new anchor.Wallet(operator),
      { commitment: "confirmed" },
    );
    return new AnchorChain(anchor, new anchor.Program(idl, provider), operator);
  }

  private pdas(authority: string) {
    const { PublicKey } = this.anchor.web3;
    const pid = this.program.programId;
    const auth = new PublicKey(authority);
    const [configPda] = PublicKey.findProgramAddressSync([Buffer.from("config")], pid);
    const [providerPda] = PublicKey.findProgramAddressSync([Buffer.from("provider"), auth.toBuffer()], pid);
    const [vault] = PublicKey.findProgramAddressSync([Buffer.from("vault"), providerPda.toBuffer()], pid);
    return { configPda, providerPda, vault };
  }

  async postReceiptBatch(p: Parameters<ChainClient["postReceiptBatch"]>[0]) {
    const { configPda, providerPda } = this.pdas(p.providerAuthority);
    return this.program.methods
      .postReceipts!([...Buffer.from(p.rootHex, "hex")], p.count, new this.anchor.BN(p.volumeMicroUsd))
      .accountsPartial({ operator: this.operator.publicKey, config: configPda, provider: providerPda })
      .rpc();
  }

  async recordCheck(p: Parameters<ChainClient["recordCheck"]>[0]) {
    const { configPda, providerPda, vault } = this.pdas(p.providerAuthority);
    const cfg = (await (this.program.account as any).config.fetch(configPda)) as {
      usdcMint: import("@solana/web3.js").PublicKey;
      treasury: import("@solana/web3.js").PublicKey;
    };
    const { TOKEN_PROGRAM_ID } = await import("@solana/spl-token");
    return this.program.methods
      .recordCheck!(p.passed, [...Buffer.from(p.evidenceHex, "hex")])
      .accountsPartial({
        operator: this.operator.publicKey,
        config: configPda,
        provider: providerPda,
        vault,
        treasury: cfg.treasury,
        usdcMint: cfg.usdcMint,
        tokenProgram: TOKEN_PROGRAM_ID,
      })
      .rpc();
  }
}

export async function createChain(): Promise<ChainClient> {
  return config.chain.mode === "anchor" ? AnchorChain.create() : new MemoryChain();
}
