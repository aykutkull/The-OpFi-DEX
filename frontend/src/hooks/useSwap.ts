import { useCallback, useState } from 'react';
import { getContract } from 'opnet';
import { useOpNet } from './useOpNet';
import { getAddresses, getPoolAddress } from '../config/contracts';

// ─── ABI for custom DEX contracts ─────────────────────────────────────────────
// Minimal ABI fragments for the LiquidityPool and Router contracts.

const POOL_ABI = [
    {
        name: 'getReserves',
        type: 'function',
        stateMutability: 'view',
        inputs: [],
        outputs: [
            { name: 'reserve0', type: 'uint256' },
            { name: 'reserve1', type: 'uint256' },
        ],
    },
    {
        name: 'swap',
        type: 'function',
        stateMutability: 'nonpayable',
        inputs: [
            { name: 'amountIn', type: 'uint256' },
            { name: 'amountOutMin', type: 'uint256' },
            { name: 'tokenIn', type: 'address' },
            { name: 'to', type: 'address' },
        ],
        outputs: [{ name: 'amountOut', type: 'uint256' }],
    },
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
    {
        name: 'removeLiquidity',
        type: 'function',
        stateMutability: 'nonpayable',
        inputs: [
            { name: 'liquidity', type: 'uint256' },
            { name: 'amount0Min', type: 'uint256' },
            { name: 'amount1Min', type: 'uint256' },
            { name: 'to', type: 'address' },
        ],
        outputs: [
            { name: 'amount0', type: 'uint256' },
            { name: 'amount1', type: 'uint256' },
        ],
    },
] as const;

const OP20_APPROVE_ABI = [
    {
        name: 'approve',
        type: 'function',
        stateMutability: 'nonpayable',
        inputs: [
            { name: 'spender', type: 'address' },
            { name: 'amount', type: 'uint256' },
        ],
        outputs: [{ name: 'success', type: 'bool' }],
    },
] as const;

// ─── Types ────────────────────────────────────────────────────────────────────

interface SwapQuote {
    readonly amountOut: bigint;
    readonly priceImpact: number;
}

interface SwapState {
    readonly quote: SwapQuote | null;
    readonly isSimulating: boolean;
    readonly isSwapping: boolean;
    readonly error: string | null;
}

interface UseSwapReturn extends SwapState {
    readonly simulateSwap: (
        tokenIn: string,
        tokenOut: string,
        amountIn: bigint,
    ) => Promise<SwapQuote | null>;
    readonly executeSwap: (
        tokenIn: string,
        tokenOut: string,
        amountIn: bigint,
        amountOutMin: bigint,
    ) => Promise<string | null>;
}

// ─── Hook ─────────────────────────────────────────────────────────────────────

const SLIPPAGE_BASIS = 100n; // 1% default slippage tolerance (in basis points / 100)
const BASIS_POINTS = 10_000n;

/**
 * useSwap — simulate and execute token swaps on OpFi pools.
 *
 * Pattern (mandatory):
 *   1. simulateSwap()   → getContract → contract.method() → check sim.revert
 *   2. executeSwap()    → sim.sendTransaction({ signer: null, mldsaSigner: null, ... })
 *
 * NEVER call sendTransaction without simulating first.
 * NEVER pass a signer on the frontend — OP_WALLET handles all signing.
 */
export function useSwap(): UseSwapReturn {
    const { provider, network, walletAddress } = useOpNet();

    const [quote, setQuote] = useState<SwapQuote | null>(null);
    const [isSimulating, setIsSimulating] = useState(false);
    const [isSwapping, setIsSwapping] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const simulateSwap = useCallback(
        async (
            tokenIn: string,
            tokenOut: string,
            amountIn: bigint,
        ): Promise<SwapQuote | null> => {
            if (!provider || !walletAddress) {
                setError('Wallet not connected');
                return null;
            }

            const poolAddress = getPoolAddress(network, tokenIn, tokenOut);
            if (!poolAddress) {
                setError('No pool found for this pair');
                return null;
            }

            setIsSimulating(true);
            setError(null);

            try {
                // eslint-disable-next-line @typescript-eslint/no-explicit-any
                const pool = getContract<any>(poolAddress, POOL_ABI, provider, network, walletAddress);

                // Read current reserves
                const reserveResult = await pool.getReserves();
                if (reserveResult.revert) {
                    throw new Error(reserveResult.revert);
                }

                const reserve0: bigint = reserveResult.properties.reserve0 as bigint;
                const reserve1: bigint = reserveResult.properties.reserve1 as bigint;

                // Determine which reserve is tokenIn
                const addresses = getAddresses(network);
                const isToken0In =
                    tokenIn.toLowerCase() ===
                    addresses.token.toLowerCase();

                const reserveIn = isToken0In ? reserve0 : reserve1;
                const reserveOut = isToken0In ? reserve1 : reserve0;

                if (reserveIn === 0n || reserveOut === 0n) {
                    throw new Error('Pool has no liquidity');
                }

                // Simulate swap
                const swapSim = await pool.swap(amountIn, 0n, tokenIn, walletAddress);
                if (swapSim.revert) {
                    throw new Error(swapSim.revert);
                }

                const amountOut: bigint = swapSim.properties.amountOut as bigint;

                // Price impact = (reserveOut - (k/newReserveIn) ) / reserveOut
                const k = reserveIn * reserveOut;
                const newReserveIn = reserveIn + amountIn;
                const expectedOut = reserveOut - k / newReserveIn;
                const priceImpact =
                    Number((expectedOut - amountOut) * 10_000n / expectedOut) / 100;

                const result: SwapQuote = { amountOut, priceImpact };
                setQuote(result);
                return result;
            } catch (err) {
                const msg = err instanceof Error ? err.message : String(err);
                setError(msg);
                return null;
            } finally {
                setIsSimulating(false);
            }
        },
        [provider, network, walletAddress],
    );

    const executeSwap = useCallback(
        async (
            tokenIn: string,
            tokenOut: string,
            amountIn: bigint,
            amountOutMin: bigint,
        ): Promise<string | null> => {
            if (!provider || !walletAddress) {
                setError('Wallet not connected');
                return null;
            }

            const poolAddress = getPoolAddress(network, tokenIn, tokenOut);
            if (!poolAddress) {
                setError('No pool found for this pair');
                return null;
            }

            setIsSwapping(true);
            setError(null);

            try {
                // Step 1: approve pool to spend tokenIn
                // eslint-disable-next-line @typescript-eslint/no-explicit-any
                const tokenContract = getContract<any>(
                    tokenIn,
                    OP20_APPROVE_ABI,
                    provider,
                    network,
                    walletAddress,
                );
                const approveSim = await tokenContract.approve(poolAddress, amountIn);
                if (approveSim.revert) {
                    throw new Error(`Approve failed: ${approveSim.revert}`);
                }
                const approveTx = await approveSim.sendTransaction({
                    signer: null,
                    mldsaSigner: null,
                    refundTo: walletAddress,
                    maximumAllowedSatToSpend: 500_000n,
                    feeRate: 10,
                    network,
                });
                if (!approveTx.transactionId) {
                    throw new Error('Approve transaction failed');
                }

                // Step 2: simulate + execute swap
                // eslint-disable-next-line @typescript-eslint/no-explicit-any
                const pool = getContract<any>(poolAddress, POOL_ABI, provider, network, walletAddress);
                const swapSim = await pool.swap(amountIn, amountOutMin, tokenIn, walletAddress);
                if (swapSim.revert) {
                    throw new Error(`Swap simulation failed: ${swapSim.revert}`);
                }

                const receipt = await swapSim.sendTransaction({
                    signer: null,
                    mldsaSigner: null,
                    refundTo: walletAddress,
                    maximumAllowedSatToSpend: 500_000n,
                    feeRate: 10,
                    network,
                });

                return receipt.transactionId ?? null;
            } catch (err) {
                const msg = err instanceof Error ? err.message : String(err);
                setError(msg);
                return null;
            } finally {
                setIsSwapping(false);
            }
        },
        [provider, network, walletAddress],
    );

    return {
        quote,
        isSimulating,
        isSwapping,
        error,
        simulateSwap,
        executeSwap,
    };
}

// ─── Re-export slippage helper ────────────────────────────────────────────────

export function withSlippage(amount: bigint, basisPoints: bigint = SLIPPAGE_BASIS): bigint {
    return (amount * (BASIS_POINTS - basisPoints)) / BASIS_POINTS;
}
