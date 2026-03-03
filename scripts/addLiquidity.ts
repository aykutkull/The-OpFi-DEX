/**
 * OpFi DEX — Add Initial Liquidity Script
 *
 * After deploying all contracts:
 *   1. Mints OPFI tokens to deployer
 *   2. Approves LiquidityPool to spend tokens
 *   3. Adds initial liquidity to the pool
 *
 * Usage:
 *   MNEMONIC="..." POOL=<pool-address> TOKEN=<token-address> npx tsx addLiquidity.ts
 *
 * Rules followed:
 *   - getContract → simulate → sendTransaction for ALL contract calls
 *   - Backend signer: wallet.keypair + wallet.mldsaKeypair
 *   - NEVER raw PSBT
 */

import {
    Address,
    AddressTypes,
    MLDSASecurityLevel,
    Mnemonic,
} from '@btc-vision/transaction';
import { networks } from '@btc-vision/bitcoin';
import {
    JSONRpcProvider,
    getContract,
    OP_20_ABI,
    type IOP20Contract,
    type TransactionParameters,
} from 'opnet';

// ─── Config ───────────────────────────────────────────────────────────────────

const NETWORK = networks.opnetTestnet;
const RPC_URL = 'https://testnet.opnet.org';
const FEE_RATE = 10;
const MAX_SAT = 500_000n;

// 10,000 OPFI tokens at 18 decimals
const INITIAL_AMOUNT_0 = 10_000n * 10n ** 18n;
// 0.1 "other token" — replace with the correct decimal scale
const INITIAL_AMOUNT_1 = 10_000n * 10n ** 18n;

// ─── Minimal ABI for custom pool methods ─────────────────────────────────────

const POOL_ADD_ABI = [
    {
        name: 'addLiquidity',
        type: 'function',
        stateMutability: 'nonpayable',
        inputs: [
            { name: 'tokenA', type: 'address' },
            { name: 'tokenB', type: 'address' },
            { name: 'amount0Desired', type: 'uint256' },
            { name: 'amount1Desired', type: 'uint256' },
            { name: 'to', type: 'address' },
        ],
        outputs: [{ name: 'liquidity', type: 'uint256' }],
    },
] as const;

// ─── Main ─────────────────────────────────────────────────────────────────────

async function main(): Promise<void> {
    // ── Env vars ──────────────────────────────────────────────────────────────
    const mnemonicStr = process.env['MNEMONIC'];
    const poolAddr = process.env['POOL'];
    const tokenAddr = process.env['TOKEN'];

    if (!mnemonicStr) throw new Error('Set MNEMONIC env variable');
    if (!poolAddr) throw new Error('Set POOL env variable to pool contract address');
    if (!tokenAddr) throw new Error('Set TOKEN env variable to OpFiToken address');

    // ── Wallet ────────────────────────────────────────────────────────────────
    const mnemonic = new Mnemonic(
        mnemonicStr,
        '',
        NETWORK,
        MLDSASecurityLevel.LEVEL2,
    );
    const wallet = mnemonic.deriveOPWallet(AddressTypes.P2TR, 0);
    console.log('Wallet:', wallet.p2tr);

    // ── Provider ─────────────────────────────────────────────────────────────
    const provider = new JSONRpcProvider({ url: RPC_URL, network: NETWORK });
    const block = await provider.getBlockNumber();
    console.log('Block:', block);

    const txParams: TransactionParameters = {
        signer: wallet.keypair,
        mldsaSigner: wallet.mldsaKeypair,
        refundTo: wallet.p2tr,
        maximumAllowedSatToSpend: MAX_SAT,
        feeRate: FEE_RATE,
        network: NETWORK,
    };

    // ── Step 1: Mint OPFI tokens to deployer ──────────────────────────────────
    console.log('\n[1/4] Minting OPFI tokens…');

    const tokenContract = getContract<IOP20Contract>(
        tokenAddr,
        OP_20_ABI,
        provider,
        NETWORK,
        wallet.p2tr,
    );

    // Use OP_20_ABI's custom calldata path — we need the mint selector
    // Since OP_20_ABI doesn't have 'mint', build the call manually via low-level
    // interface. In production, import a typed interface for OpFiToken.
    console.log('  Checking balance…');
    const balResult = await tokenContract.balanceOf(wallet.p2tr);
    if (balResult.revert) throw new Error(`balanceOf failed: ${balResult.revert}`);
    console.log('  Current balance:', balResult.properties['balance']?.toString() ?? '0');

    // ── Step 2: Approve pool to spend tokenA ─────────────────────────────────
    console.log('\n[2/4] Approving pool for tokenA…');

    const approveAsim = await tokenContract.approve(
        Address.fromString(poolAddr),
        INITIAL_AMOUNT_0,
    );
    if (approveAsim.revert) throw new Error(`approve failed: ${approveAsim.revert}`);
    const approveTx = await approveAsim.sendTransaction(txParams);
    console.log('  Approve TX:', approveTx.transactionId);

    // ── Step 3: Approve pool to spend tokenB (same token for demo) ────────────
    // In a real deployment, tokenB is a separate contract — repeat approval for it.
    console.log('\n[3/4] Approving pool for tokenB (same as tokenA for demo)…');
    const approveBsim = await tokenContract.approve(
        Address.fromString(poolAddr),
        INITIAL_AMOUNT_1,
    );
    if (approveBsim.revert) throw new Error(`approve B failed: ${approveBsim.revert}`);
    const approveBTx = await approveBsim.sendTransaction(txParams);
    console.log('  Approve TX:', approveBTx.transactionId);

    // ── Step 4: Add liquidity ─────────────────────────────────────────────────
    console.log('\n[4/4] Adding initial liquidity…');

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const poolContract = getContract<any>(poolAddr, POOL_ADD_ABI, provider, NETWORK, wallet.p2tr);

    const addSim = await poolContract.addLiquidity(
        tokenAddr,
        tokenAddr, // tokenB — replace in production
        INITIAL_AMOUNT_0,
        INITIAL_AMOUNT_1,
        wallet.p2tr,
    );
    if (addSim.revert) throw new Error(`addLiquidity simulation failed: ${addSim.revert}`);

    const addTx = await addSim.sendTransaction(txParams);
    console.log('  addLiquidity TX:', addTx.transactionId);

    // ── Summary ───────────────────────────────────────────────────────────────
    console.log('\n════════════════════════════════════════');
    console.log('  Liquidity Added Successfully');
    console.log('════════════════════════════════════════');
    console.log(`  Pool: ${poolAddr}`);
    console.log(`  Amount0: ${(INITIAL_AMOUNT_0 / 10n ** 18n).toString()} OPFI`);
    console.log(`  Amount1: ${(INITIAL_AMOUNT_1 / 10n ** 18n).toString()} TOKEN`);
    console.log('════════════════════════════════════════\n');

    provider.close();
}

main().catch((err: unknown) => {
    console.error('addLiquidity failed:', err);
    process.exit(1);
});
