import { type Network } from '@btc-vision/bitcoin';
import { type IOP20Contract, type JSONRpcProvider, OP_20_ABI, getContract } from 'opnet';

// ─── Types ────────────────────────────────────────────────────────────────────

interface CacheKey {
    readonly address: string;
    readonly network: string;
}

function cacheKeyStr(key: CacheKey): string {
    return `${key.network}:${key.address}`;
}

// ─── ContractService ─────────────────────────────────────────────────────────

/**
 * Singleton service that caches contract instances to avoid redundant
 * provider calls and getContract() overhead on every render.
 *
 * ALWAYS use this service instead of calling getContract() directly.
 */
class ContractService {
    readonly #cache = new Map<string, IOP20Contract>();

    /**
     * Get or create a typed OP20 contract instance.
     */
    public getOP20(
        address: string,
        provider: JSONRpcProvider,
        network: Network,
        sender: string,
    ): IOP20Contract {
        const key = cacheKeyStr({ address, network: network.bech32 });
        const cached = this.#cache.get(key);
        if (cached) return cached;

        const contract = getContract<IOP20Contract>(address, OP_20_ABI, provider, network, sender);
        this.#cache.set(key, contract);
        return contract;
    }

    /**
     * Clear all cached instances (e.g. on network switch or wallet disconnect).
     */
    public clearCache(): void {
        this.#cache.clear();
    }
}

/** Module-level singleton — import this everywhere instead of `new ContractService()`. */
export const contractService = new ContractService();
