//! Rachma — provider registry, stake, receipts and reputation for a verified inference marketplace.
//!
//! What lives on-chain:
//!   * Provider identity (authority = the ed25519 key that signs every receipt) and listed price/model
//!   * USDC stake in a PDA vault, slashed to the treasury when a spot-check fails
//!   * Merkle roots of signed receipt batches (anyone can prove a receipt was included)
//!   * Reputation, recomputed on every check
//!
//! What does NOT happen on-chain: verifying model output. The off-chain verifier does that and the
//! operator key reports the result here with an evidence hash.

use anchor_lang::prelude::*;
use anchor_spl::token_interface::{transfer_checked, Mint, TokenAccount, TokenInterface, TransferChecked};

declare_id!("GHLXRMsKRTpsU353G9Q8sdqZ5idfqnuB3pKr8WQvorqm");

pub const MAX_ID_LEN: usize = 32;
pub const MAX_MODEL_LEN: usize = 64;

#[program]
pub mod rachma {
    use super::*;

    pub fn initialize(ctx: Context<Initialize>, verifier: Pubkey, min_stake: u64, slash_bps: u16) -> Result<()> {
        require!(slash_bps <= 10_000, RachmaError::InvalidBps);
        let cfg = &mut ctx.accounts.config;
        cfg.admin = ctx.accounts.admin.key();
        cfg.verifier = verifier;
        cfg.usdc_mint = ctx.accounts.usdc_mint.key();
        cfg.treasury = ctx.accounts.treasury.key();
        cfg.min_stake = min_stake;
        cfg.slash_bps = slash_bps;
        cfg.bump = ctx.bumps.config;
        Ok(())
    }

    pub fn set_verifier(ctx: Context<AdminOnly>, verifier: Pubkey) -> Result<()> {
        ctx.accounts.config.verifier = verifier;
        Ok(())
    }

    pub fn register_provider(
        ctx: Context<RegisterProvider>,
        provider_id: String,
        model: String,
        price: u64,
        stake: u64,
    ) -> Result<()> {
        require!(provider_id.len() <= MAX_ID_LEN, RachmaError::IdTooLong);
        require!(model.len() <= MAX_MODEL_LEN, RachmaError::ModelTooLong);
        require!(stake >= ctx.accounts.config.min_stake, RachmaError::StakeTooLow);

        transfer_checked(
            CpiContext::new(
                ctx.accounts.token_program.to_account_info(),
                TransferChecked {
                    from: ctx.accounts.authority_token.to_account_info(),
                    mint: ctx.accounts.usdc_mint.to_account_info(),
                    to: ctx.accounts.vault.to_account_info(),
                    authority: ctx.accounts.authority.to_account_info(),
                },
            ),
            stake,
            ctx.accounts.usdc_mint.decimals,
        )?;

        let p = &mut ctx.accounts.provider;
        p.authority = ctx.accounts.authority.key();
        p.provider_id = provider_id;
        p.model = model;
        p.price = price;
        p.stake = stake;
        p.total_calls = 0;
        p.total_volume = 0;
        p.checks_passed = 0;
        p.checks_failed = 0;
        p.slashes = 0;
        p.reputation_bps = compute_reputation(0, 0);
        p.last_root = [0u8; 32];
        p.batches = 0;
        p.registered_at = Clock::get()?.unix_timestamp;
        p.active = true;
        p.bump = ctx.bumps.provider;
        p.vault_bump = ctx.bumps.vault;

        emit!(ProviderRegistered { provider: p.key(), authority: p.authority, price, stake });
        Ok(())
    }

    pub fn update_listing(ctx: Context<UpdateListing>, price: u64) -> Result<()> {
        ctx.accounts.provider.price = price;
        Ok(())
    }

    pub fn add_stake(ctx: Context<AddStake>, amount: u64) -> Result<()> {
        transfer_checked(
            CpiContext::new(
                ctx.accounts.token_program.to_account_info(),
                TransferChecked {
                    from: ctx.accounts.authority_token.to_account_info(),
                    mint: ctx.accounts.usdc_mint.to_account_info(),
                    to: ctx.accounts.vault.to_account_info(),
                    authority: ctx.accounts.authority.to_account_info(),
                },
            ),
            amount,
            ctx.accounts.usdc_mint.decimals,
        )?;
        let p = &mut ctx.accounts.provider;
        p.stake = p.stake.checked_add(amount).ok_or(RachmaError::Overflow)?;
        p.active = p.stake >= ctx.accounts.config.min_stake;
        Ok(())
    }

    /// Operator anchors a Merkle root of signed receipts for one provider.
    pub fn post_receipts(ctx: Context<OperatorOnProvider>, root: [u8; 32], count: u32, volume: u64) -> Result<()> {
        let p = &mut ctx.accounts.provider;
        p.total_calls = p.total_calls.checked_add(count as u64).ok_or(RachmaError::Overflow)?;
        p.total_volume = p.total_volume.checked_add(volume).ok_or(RachmaError::Overflow)?;
        p.batches = p.batches.checked_add(1).ok_or(RachmaError::Overflow)?;
        p.last_root = root;
        emit!(ReceiptBatchPosted { provider: p.key(), root, count, volume, batch: p.batches });
        Ok(())
    }

    /// Operator reports a spot-check result. A failure slashes `slash_bps` of stake to the treasury.
    pub fn record_check(ctx: Context<RecordCheck>, passed: bool, evidence_hash: [u8; 32]) -> Result<()> {
        let cfg = &ctx.accounts.config;
        let mut slashed: u64 = 0;

        if passed {
            let p = &mut ctx.accounts.provider;
            p.checks_passed = p.checks_passed.saturating_add(1);
        } else {
            let (stake, authority, bump) = {
                let p = &ctx.accounts.provider;
                (p.stake, p.authority, p.bump)
            };
            slashed = (stake as u128 * cfg.slash_bps as u128 / 10_000) as u64;
            slashed = slashed.min(ctx.accounts.vault.amount);
            if slashed > 0 {
                let seeds: &[&[u8]] = &[b"provider", authority.as_ref(), &[bump]];
                transfer_checked(
                    CpiContext::new_with_signer(
                        ctx.accounts.token_program.to_account_info(),
                        TransferChecked {
                            from: ctx.accounts.vault.to_account_info(),
                            mint: ctx.accounts.usdc_mint.to_account_info(),
                            to: ctx.accounts.treasury.to_account_info(),
                            authority: ctx.accounts.provider.to_account_info(),
                        },
                        &[seeds],
                    ),
                    slashed,
                    ctx.accounts.usdc_mint.decimals,
                )?;
            }
            let p = &mut ctx.accounts.provider;
            p.checks_failed = p.checks_failed.saturating_add(1);
            p.slashes = p.slashes.saturating_add(1);
            p.stake = p.stake.saturating_sub(slashed);
            if p.stake < cfg.min_stake {
                p.active = false;
            }
        }

        let p = &mut ctx.accounts.provider;
        p.reputation_bps = compute_reputation(p.checks_passed, p.checks_failed);
        emit!(CheckRecorded {
            provider: p.key(),
            passed,
            evidence_hash,
            slashed,
            reputation_bps: p.reputation_bps,
            active: p.active,
        });
        Ok(())
    }
}

/// 5000 with no checks; otherwise passed / (passed + 3 * failed), in basis points.
/// Mirrored by `reputationBps` in packages/shared.
pub fn compute_reputation(passed: u32, failed: u32) -> u16 {
    if passed == 0 && failed == 0 {
        return 5_000;
    }
    let p = passed as u64;
    let f = failed as u64;
    ((p * 10_000) / (p + 3 * f)) as u16
}

// ---------------------------------------------------------------- accounts

#[account]
#[derive(InitSpace)]
pub struct Config {
    pub admin: Pubkey,
    pub verifier: Pubkey,
    pub usdc_mint: Pubkey,
    pub treasury: Pubkey,
    pub min_stake: u64,
    pub slash_bps: u16,
    pub bump: u8,
}

#[account]
#[derive(InitSpace)]
pub struct Provider {
    pub authority: Pubkey,
    #[max_len(MAX_ID_LEN)]
    pub provider_id: String,
    #[max_len(MAX_MODEL_LEN)]
    pub model: String,
    /// Price per call in USDC base units (6 decimals).
    pub price: u64,
    pub stake: u64,
    pub total_calls: u64,
    pub total_volume: u64,
    pub checks_passed: u32,
    pub checks_failed: u32,
    pub slashes: u32,
    pub reputation_bps: u16,
    pub last_root: [u8; 32],
    pub batches: u32,
    pub registered_at: i64,
    pub active: bool,
    pub bump: u8,
    pub vault_bump: u8,
}

#[derive(Accounts)]
pub struct Initialize<'info> {
    #[account(mut)]
    pub admin: Signer<'info>,
    #[account(init, payer = admin, space = 8 + Config::INIT_SPACE, seeds = [b"config"], bump)]
    pub config: Account<'info, Config>,
    pub usdc_mint: InterfaceAccount<'info, Mint>,
    #[account(token::mint = usdc_mint)]
    pub treasury: InterfaceAccount<'info, TokenAccount>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct AdminOnly<'info> {
    pub admin: Signer<'info>,
    #[account(mut, seeds = [b"config"], bump = config.bump, has_one = admin)]
    pub config: Account<'info, Config>,
}

#[derive(Accounts)]
pub struct RegisterProvider<'info> {
    #[account(mut)]
    pub authority: Signer<'info>,
    #[account(seeds = [b"config"], bump = config.bump, has_one = usdc_mint)]
    pub config: Account<'info, Config>,
    #[account(
        init,
        payer = authority,
        space = 8 + Provider::INIT_SPACE,
        seeds = [b"provider", authority.key().as_ref()],
        bump
    )]
    pub provider: Account<'info, Provider>,
    #[account(
        init,
        payer = authority,
        seeds = [b"vault", provider.key().as_ref()],
        bump,
        token::mint = usdc_mint,
        token::authority = provider,
        token::token_program = token_program
    )]
    pub vault: InterfaceAccount<'info, TokenAccount>,
    #[account(mut, token::mint = usdc_mint, token::authority = authority)]
    pub authority_token: InterfaceAccount<'info, TokenAccount>,
    pub usdc_mint: InterfaceAccount<'info, Mint>,
    pub token_program: Interface<'info, TokenInterface>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct UpdateListing<'info> {
    pub authority: Signer<'info>,
    #[account(mut, seeds = [b"provider", authority.key().as_ref()], bump = provider.bump, has_one = authority)]
    pub provider: Account<'info, Provider>,
}

#[derive(Accounts)]
pub struct AddStake<'info> {
    pub authority: Signer<'info>,
    #[account(seeds = [b"config"], bump = config.bump, has_one = usdc_mint)]
    pub config: Account<'info, Config>,
    #[account(mut, seeds = [b"provider", authority.key().as_ref()], bump = provider.bump, has_one = authority)]
    pub provider: Account<'info, Provider>,
    #[account(mut, seeds = [b"vault", provider.key().as_ref()], bump = provider.vault_bump)]
    pub vault: InterfaceAccount<'info, TokenAccount>,
    #[account(mut, token::mint = usdc_mint, token::authority = authority)]
    pub authority_token: InterfaceAccount<'info, TokenAccount>,
    pub usdc_mint: InterfaceAccount<'info, Mint>,
    pub token_program: Interface<'info, TokenInterface>,
}

#[derive(Accounts)]
pub struct OperatorOnProvider<'info> {
    pub operator: Signer<'info>,
    #[account(seeds = [b"config"], bump = config.bump, constraint = config.verifier == operator.key() @ RachmaError::NotVerifier)]
    pub config: Account<'info, Config>,
    #[account(mut, seeds = [b"provider", provider.authority.as_ref()], bump = provider.bump)]
    pub provider: Account<'info, Provider>,
}

#[derive(Accounts)]
pub struct RecordCheck<'info> {
    pub operator: Signer<'info>,
    #[account(
        seeds = [b"config"],
        bump = config.bump,
        has_one = treasury,
        has_one = usdc_mint,
        constraint = config.verifier == operator.key() @ RachmaError::NotVerifier
    )]
    pub config: Account<'info, Config>,
    #[account(mut, seeds = [b"provider", provider.authority.as_ref()], bump = provider.bump)]
    pub provider: Account<'info, Provider>,
    #[account(mut, seeds = [b"vault", provider.key().as_ref()], bump = provider.vault_bump)]
    pub vault: InterfaceAccount<'info, TokenAccount>,
    #[account(mut)]
    pub treasury: InterfaceAccount<'info, TokenAccount>,
    pub usdc_mint: InterfaceAccount<'info, Mint>,
    pub token_program: Interface<'info, TokenInterface>,
}

// ---------------------------------------------------------------- events & errors

#[event]
pub struct ProviderRegistered {
    pub provider: Pubkey,
    pub authority: Pubkey,
    pub price: u64,
    pub stake: u64,
}

#[event]
pub struct ReceiptBatchPosted {
    pub provider: Pubkey,
    pub root: [u8; 32],
    pub count: u32,
    pub volume: u64,
    pub batch: u32,
}

#[event]
pub struct CheckRecorded {
    pub provider: Pubkey,
    pub passed: bool,
    pub evidence_hash: [u8; 32],
    pub slashed: u64,
    pub reputation_bps: u16,
    pub active: bool,
}

#[error_code]
pub enum RachmaError {
    #[msg("Basis points must be <= 10000")]
    InvalidBps,
    #[msg("Provider id too long")]
    IdTooLong,
    #[msg("Model name too long")]
    ModelTooLong,
    #[msg("Stake below the minimum")]
    StakeTooLow,
    #[msg("Only the configured verifier can do this")]
    NotVerifier,
    #[msg("Arithmetic overflow")]
    Overflow,
}

#[cfg(test)]
mod tests {
    use super::compute_reputation;

    #[test]
    fn reputation_matches_ts() {
        assert_eq!(compute_reputation(0, 0), 5000);
        assert_eq!(compute_reputation(5, 0), 10000);
        assert_eq!(compute_reputation(3, 1), 5000);
        assert_eq!(compute_reputation(0, 1), 0);
    }
}
