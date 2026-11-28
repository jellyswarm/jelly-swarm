# Escrow wallet operations

## Safety controls

- `MAX_ESCROW_BALANCE_USDC` defaults to 500. Quotes pause when the escrow's on-chain USDC plus active ten-minute quote reservations would exceed this cap.
- `MIN_ESCROW_PAYOUTS_OF_GAS` defaults to 10 transfers. Quotes pause below that many estimated payouts' worth of HYPE.
- Outgoing USDC transfers are compared with stored payout intents. The backend logs `unrecognized_escrow_usdc_outflow` when a transfer is not recognized. Route backend logs to an alert channel.
- `JOBS_PAUSED=true` disables new quotes while operators investigate.

## Escrow key rotation

1. Set `JOBS_PAUSED=true` in the backend host and verify new quote requests return `jobs_paused`.
2. Review open jobs and either let their payouts complete or resolve them using the treasury-signed admin flow.
3. Generate a new Elysium EOA using the approved wallet custody process. Never put a recovery phrase or key in Git, tickets, or chat.
4. Set `ESCROW_PUBLIC_KEY` and `ESCROW_PRIVATE_KEY` together in the backend host. Confirm the backend validates that the key derives the configured address.
5. Fund the new wallet with a small HYPE buffer from the gas operations wallet. Confirm the configured token, chain and treasury addresses.
6. Run a small paid staging job and verify the payment and payout transfers on Elysium. Do not resume production quotes until the new wallet has passed review.
7. Transfer remaining USDC from the old wallet only after all open jobs are resolved. Keep the old key disabled and retain its public address for audit history.
8. Remove `JOBS_PAUSED` or set it to `false`; verify health and create a small production quote.

## Incident response

If an unknown outgoing transfer or suspected key exposure appears, pause quotes immediately, preserve backend logs and transaction hashes, and have the treasury operator decide how to handle outstanding jobs and remaining funds. A balance cap limits exposure; it does not make the EOA non-custodial or prevent a compromised key from spending the capped balance.
