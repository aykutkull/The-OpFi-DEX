import { useCallback, useEffect, useMemo, useState } from 'react';
import { type Network, networks } from '@btc-vision/bitcoin';
import { useWalletConnect } from '@btc-vision/walletconnect';
import { JSONRpcProvider } from 'opnet';
import { contractService } from '../services/ContractService';
import { getRpcUrl } from '../config/contracts';

// ─── Types ────────────────────────────────────────────────────────────────────

interface UseOpNetReturn {
    readonly provider: JSONRpcProvider | null;
    readonly network: Network;
    readonly walletAddress: string | null;
    readonly isConnected: boolean;
    readonly switchNetwork: (network: Network) => void;
}

// ─── Hook ─────────────────────────────────────────────────────────────────────

/**
 * Central OPNet hook — exposes a cached JSONRpcProvider, the active network,
 * and the connected wallet address. Handles network-switch events automatically
 * WITHOUT requiring a page refresh.
 *
 * ALWAYS use this hook as the single source of truth for network state.
 */
export function useOpNet(): UseOpNetReturn {
    const { isConnected, address, network: walletNetwork } = useWalletConnect();

    const [network, setNetwork] = useState<Network>(networks.opnetTestnet);

    // Sync from wallet
    useEffect(() => {
        if (isConnected && walletNetwork) {
            if (walletNetwork !== network) {
                contractService.clearCache();
                setNetwork(walletNetwork);
            }
        }
    }, [isConnected, walletNetwork, network]);

    // Build a stable provider for the current network
    const provider = useMemo<JSONRpcProvider | null>(() => {
        try {
            return new JSONRpcProvider({ url: getRpcUrl(network), network });
        } catch {
            return null;
        }
    }, [network]);

    const switchNetwork = useCallback((next: Network) => {
        contractService.clearCache();
        setNetwork(next);
    }, []);

    return {
        provider,
        network,
        walletAddress: address ?? null,
        isConnected,
        switchNetwork,
    };
}
