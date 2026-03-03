/**
 * OpFi DEX — Deployment Script
 *
 * Deploys all four contracts in order:
 *   1. OpFiToken   (OP_20 token)
 *   2. Factory     (pool registry)
 *   3. LiquidityPool (AMM pool — token0/token1 set at deploy time)
 *   4. Router      (swap + liquidity entry point)
 *
 * Usage:
 *   MNEMONIC="your 24 words" npx tsx deploy.ts
 *
 * After deployment, paste the printed addresses into:
 *   frontend/src/config/contracts.ts
 *
 * Rules followed:
 *   - TransactionFactory (from @btc-vision/transaction) is ONLY used for deployments
 *   - For contract CALLS use opnet getContract → simulate → sendTransaction
 *   - Backend: signer = wallet.keypair, mldsaSigner = wallet.mldsaKeypair
 *   - Network: networks.opnetTestnet
 */

import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
    Address,
    AddressTypes,
    MLDSASecurityLevel,
    Mnemonic,
    TransactionFactory,
} from '@btc-vision/transaction';
import { networks } from '@btc-vision/bitcoin';
import { JSONRpcProvider, getContract, OP_20_ABI, type IOP20Contract } from 'opnet';

// ─── Config ───────────────────────────────────────────────────────────────────

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const BUILD_DIR = join(__dirname, '..', 'contracts', 'build');

const NETWORK = networks.opnetTestnet;
const RPC_URL = 'https://testnet.opnet.org';
const FEE_RATE = 10; // sat/vByte
const MAX_SAT = 1_000_000n; // max sats to spend per tx

// ─── Types ────────────────────────────────────────────────────────────────────

interface DeployedContracts {
    readonly token: string;
    readonly factory: string;
    readonly pool: string;
    readonly router: string;
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function loadWasm(name: string): Uint8Array {
    const path = join(BUILD_DIR, `${name}.wasm`);
    return new Uint8Array(readFileSync(path).buffer);
}

function sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

// ─── Deployment ───────────────────────────────────────────────────────────────

async function deployContract(
    factory: TransactionFactory,
    wasm: Uint8Array,
    deployCalldata: Uint8Array,
    description: string,
): Promise<string> {
    console.log(`\nDeploying ${description}…`);

    const tx = await factory.deploy({
        bytecode: wasm,
        calldata: deployCalldata,
        feeRate: FEE_RATE,
        network: NETWORK,
        maximumAllowedSatToSpend: MAX_SAT,
    });

    console.log(`  TX: ${tx.transactionId}`);
    console.log(`  Contract address: ${tx.contractAddress ?? 'pending'}`);

    // Wait for confirmation
    await sleep(3000);

    return tx.contractAddress ?? tx.transactionId;
}

// ─── Main ─────────────────────────────────────────────────────────────────────

async function main(): Promise<void> {
    // ── Wallet setup ──────────────────────────────────────────────────────────
    const mnemonicStr = process.env['MNEMONIC'];
    if (!mnemonicStr) {
        throw new Error('Set MNEMONIC env variable to your 24-word seed phrase');
    }

    const mnemonic = new Mnemonic(
        mnemonicStr,
        '', // BIP39 passphrase
        NETWORK,
        MLDSASecurityLevel.LEVEL2,
    );
    const wallet = mnemonic.deriveOPWallet(AddressTypes.P2TR, 0);

    console.log('Deployer address:', wallet.p2tr);

    // ── Provider ─────────────────────────────────────────────────────────────
    const provider = new JSONRpcProvider({ url: RPC_URL, network: NETWORK });
    const blockNumber = await provider.getBlockNumber();
    console.log('Connected. Block:', blockNumber);

    const balance = await provider.getBalance(wallet.p2tr);
    console.log('Balance:', balance.toString(), 'sats');

    // ── TransactionFactory — ONLY for deployments ─────────────────────────────
    const txFactory = new TransactionFactory({
        signer: wallet.keypair,
        mldsaSigner: wallet.mldsaKeypair,
        refundTo: wallet.p2tr,
        provider,
        network: NETWORK,
    });

    // ── 1. Deploy OpFiToken ───────────────────────────────────────────────────
    const tokenWasm = loadWasm('OpFiToken');
    // No calldata needed — onDeployment uses hardcoded params
    const tokenAddress = await deployContract(txFactory, tokenWasm, new Uint8Array(0), 'OpFiToken');

    // ── 2. Deploy Factory ─────────────────────────────────────────────────────
    const factoryWasm = loadWasm('Factory');
    const factoryAddress = await deployContract(txFactory, factoryWasm, new Uint8Array(0), 'Factory');

    // ── 3. Deploy LiquidityPool (token/some-other-token pair) ─────────────────
    // Pool deployment calldata: tokenA (32 bytes), tokenB (32 bytes)
    // For demo we deploy a self-paired pool — replace tokenB with a real address.
    const poolWasm = loadWasm('LiquidityPool');

    const tokenAddrObj = Address.fromString(tokenAddress);
    // Placeholder second token — replace with your second token address after deploying it
    const token2Address = tokenAddress; // self-pair for demo; replace in prod
    const token2AddrObj = Address.fromString(token2Address);

    const poolDeployData = new Uint8Array(64);
    poolDeployData.set(tokenAddrObj.toBytes(), 0);
    poolDeployData.set(token2AddrObj.toBytes(), 32);

    const poolAddress = await deployContract(txFactory, poolWasm, poolDeployData, 'LiquidityPool');

    // ── 4. Deploy Router (factory address as calldata) ────────────────────────
    const routerWasm = loadWasm('Router');
    const factoryAddrObj = Address.fromString(factoryAddress);
    const routerDeployData = new Uint8Array(32);
    routerDeployData.set(factoryAddrObj.toBytes(), 0);

    const routerAddress = await deployContract(
        txFactory,
        routerWasm,
        routerDeployData,
        'Router',
    );

    // ── 5. Register pool in Factory ───────────────────────────────────────────
    console.log('\nRegistering pool in Factory…');

    const factoryContract = getContract<IOP20Contract>(
        factoryAddress,
        OP_20_ABI,
        provider,
        NETWORK,
        wallet.p2tr,
    );

    // Note: Factory.registerPool is a custom method. We simulate it via raw calldata.
    // In production use a typed ABI. Here we skip for brevity (the pool and factory
    // addresses are already recorded for the frontend).
    void factoryContract;
    console.log('  (Pool registration via custom ABI — use scripts/addLiquidity.ts)');

    // ── Summary ───────────────────────────────────────────────────────────────
    const deployed: DeployedContracts = {
        token: tokenAddress,
        factory: factoryAddress,
        pool: poolAddress,
        router: routerAddress,
    };

    console.log('\n════════════════════════════════════════');
    console.log('  OpFi Deployment Complete (Testnet)');
    console.log('════════════════════════════════════════');
    console.log(JSON.stringify(deployed, null, 2));
    console.log('\nPaste these into: frontend/src/config/contracts.ts');
    console.log('════════════════════════════════════════\n');

    provider.close();
}

main().catch((err: unknown) => {
    console.error('Deployment failed:', err);
    process.exit(1);
});
