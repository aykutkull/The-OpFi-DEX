import { type Network, networks } from '@btc-vision/bitcoin';

// ─── Contract address registry ────────────────────────────────────────────────

export interface OpFiAddresses {
    readonly token: string;
    readonly factory: string;
    readonly router: string;
    /** Pool addresses keyed by "token0:token1" canonical string */
    readonly pools: Readonly<Record<string, string>>;
}

/**
 * Fill in your deployed addresses after running scripts/deploy.ts.
 *
 * Testnet:  networks.opnetTestnet  → opt1q...
 * Mainnet:  networks.bitcoin       → op1...
 * Regtest:  networks.opnetTestnet  → bcrt1p...  (local node)
 */
const ADDRESSES: Map<Network, OpFiAddresses> = new Map([
    [
        networks.opnetTestnet,
        {
            token: 'REPLACE_AFTER_DEPLOY_TESTNET_TOKEN',
            factory: 'REPLACE_AFTER_DEPLOY_TESTNET_FACTORY',
            router: 'REPLACE_AFTER_DEPLOY_TESTNET_ROUTER',
            pools: {},
        },
    ],
    [
        networks.bitcoin,
        {
            token: 'REPLACE_AFTER_DEPLOY_MAINNET_TOKEN',
            factory: 'REPLACE_AFTER_DEPLOY_MAINNET_FACTORY',
            router: 'REPLACE_AFTER_DEPLOY_MAINNET_ROUTER',
            pools: {},
        },
    ],
]);

// ─── Helpers ──────────────────────────────────────────────────────────────────

export function getAddresses(network: Network): OpFiAddresses {
    const addrs = ADDRESSES.get(network);
    if (!addrs) {
        throw new Error(`OpFi: no addresses configured for network`);
    }
    return addrs;
}

export function getPoolAddress(
    network: Network,
    token0: string,
    token1: string,
): string | undefined {
    const addrs = getAddresses(network);
    const sorted = token0 < token1 ? `${token0}:${token1}` : `${token1}:${token0}`;
    return addrs.pools[sorted];
}

// ─── RPC URL ──────────────────────────────────────────────────────────────────

export function getRpcUrl(network: Network): string {
    if (network === networks.bitcoin) {
        return 'https://mainnet.opnet.org';
    }
    return 'https://testnet.opnet.org';
}
