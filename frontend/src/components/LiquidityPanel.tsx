import { type ChangeEvent, useCallback, useState } from 'react';
import { getContract } from 'opnet';
import { useOpNet } from '../hooks/useOpNet';
import { getAddresses, getPoolAddress } from '../config/contracts';

// ─── Minimal ABIs ─────────────────────────────────────────────────────────────

const POOL_LIQUIDITY_ABI = [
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
] as const;

const APPROVE_ABI = [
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

type TabMode = 'add' | 'remove';

// ─── Component ────────────────────────────────────────────────────────────────

/**
 * LiquidityPanel — add / remove liquidity from an OpFi pool.
 */
export function LiquidityPanel(): JSX.Element {
    const { provider, network, walletAddress, isConnected } = useOpNet();

    const [tab, setTab] = useState<TabMode>('add');
    const [amount0, setAmount0] = useState<string>('');
    const [amount1, setAmount1] = useState<string>('');
    const [lpAmount, setLpAmount] = useState<string>('');

    const [isLoading, setIsLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [txId, setTxId] = useState<string | null>(null);

    // ─── Add Liquidity ────────────────────────────────────────────────────────

    const handleAdd = useCallback(async (): Promise<void> => {
        if (!provider || !walletAddress) return;

        setIsLoading(true);
        setError(null);
        setTxId(null);

        try {
            const addrs = getAddresses(network);
            const tokenA = addrs.token;
            const tokenB = addrs.factory; // placeholder — replace with second token address

            const poolAddress = getPoolAddress(network, tokenA, tokenB);
            if (!poolAddress) throw new Error('Pool not found for this pair');

            const a0 = BigInt(Math.floor(parseFloat(amount0) * 1e18));
            const a1 = BigInt(Math.floor(parseFloat(amount1) * 1e18));

            const txParams = {
                signer: null,
                mldsaSigner: null,
                refundTo: walletAddress,
                maximumAllowedSatToSpend: 500_000n,
                feeRate: 10,
                network,
            } as const;

            // Approve pool to spend both tokens
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            const tokenAContract = getContract<any>(tokenA, APPROVE_ABI, provider, network, walletAddress);
            const approveA = await tokenAContract.approve(poolAddress, a0);
            if (approveA.revert) throw new Error(`Approve A failed: ${approveA.revert}`);
            await approveA.sendTransaction(txParams);

            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            const tokenBContract = getContract<any>(tokenB, APPROVE_ABI, provider, network, walletAddress);
            const approveB = await tokenBContract.approve(poolAddress, a1);
            if (approveB.revert) throw new Error(`Approve B failed: ${approveB.revert}`);
            await approveB.sendTransaction(txParams);

            // Add liquidity
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            const pool = getContract<any>(poolAddress, POOL_LIQUIDITY_ABI, provider, network, walletAddress);
            const sim = await pool.addLiquidity(tokenA, tokenB, a0, a1, walletAddress);
            if (sim.revert) throw new Error(`Simulation failed: ${sim.revert}`);

            const receipt = await sim.sendTransaction(txParams);
            setTxId(receipt.transactionId ?? null);
            setAmount0('');
            setAmount1('');
        } catch (err) {
            setError(err instanceof Error ? err.message : String(err));
        } finally {
            setIsLoading(false);
        }
    }, [provider, network, walletAddress, amount0, amount1]);

    // ─── Remove Liquidity ─────────────────────────────────────────────────────

    const handleRemove = useCallback(async (): Promise<void> => {
        if (!provider || !walletAddress) return;

        setIsLoading(true);
        setError(null);
        setTxId(null);

        try {
            const addrs = getAddresses(network);
            const tokenA = addrs.token;
            const tokenB = addrs.factory; // placeholder

            const poolAddress = getPoolAddress(network, tokenA, tokenB);
            if (!poolAddress) throw new Error('Pool not found for this pair');

            const lp = BigInt(Math.floor(parseFloat(lpAmount) * 1e18));
            const txParams = {
                signer: null,
                mldsaSigner: null,
                refundTo: walletAddress,
                maximumAllowedSatToSpend: 500_000n,
                feeRate: 10,
                network,
            } as const;

            // Approve pool to burn LP tokens
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            const lpContract = getContract<any>(poolAddress, APPROVE_ABI, provider, network, walletAddress);
            const approveLp = await lpContract.approve(poolAddress, lp);
            if (approveLp.revert) throw new Error(`LP approve failed: ${approveLp.revert}`);
            await approveLp.sendTransaction(txParams);

            // Remove liquidity with 1% slippage on both outputs
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            const pool = getContract<any>(poolAddress, POOL_LIQUIDITY_ABI, provider, network, walletAddress);

            // Get reserves first to compute min amounts
            const reservesResult = await pool.getReserves();
            if (reservesResult.revert) throw new Error(reservesResult.revert);

            const reserve0: bigint = reservesResult.properties.reserve0 as bigint;
            const reserve1: bigint = reservesResult.properties.reserve1 as bigint;
            const min0 = (reserve0 * lp * 99n) / (100n * 10n ** 18n);
            const min1 = (reserve1 * lp * 99n) / (100n * 10n ** 18n);

            const sim = await pool.removeLiquidity(lp, min0, min1, walletAddress);
            if (sim.revert) throw new Error(`Simulation failed: ${sim.revert}`);

            const receipt = await sim.sendTransaction(txParams);
            setTxId(receipt.transactionId ?? null);
            setLpAmount('');
        } catch (err) {
            setError(err instanceof Error ? err.message : String(err));
        } finally {
            setIsLoading(false);
        }
    }, [provider, network, walletAddress, lpAmount]);

    // ─── Render ───────────────────────────────────────────────────────────────

    return (
        <div className="panel liquidity-panel">
            <h2>Liquidity</h2>

            <div className="tab-bar">
                <button
                    className={`tab ${tab === 'add' ? 'active' : ''}`}
                    onClick={() => setTab('add')}>
                    Add
                </button>
                <button
                    className={`tab ${tab === 'remove' ? 'active' : ''}`}
                    onClick={() => setTab('remove')}>
                    Remove
                </button>
            </div>

            {error && <div className="error-banner">{error}</div>}

            {tab === 'add' ? (
                <div className="add-form">
                    <div className="input-group">
                        <label htmlFor="amount0">Token A Amount</label>
                        <input
                            id="amount0"
                            type="number"
                            min="0"
                            step="any"
                            placeholder="0.0"
                            value={amount0}
                            onChange={(e: ChangeEvent<HTMLInputElement>) =>
                                setAmount0(e.target.value)
                            }
                            disabled={!isConnected}
                        />
                        <span className="token-label">OPFI</span>
                    </div>

                    <div className="input-group">
                        <label htmlFor="amount1">Token B Amount</label>
                        <input
                            id="amount1"
                            type="number"
                            min="0"
                            step="any"
                            placeholder="0.0"
                            value={amount1}
                            onChange={(e: ChangeEvent<HTMLInputElement>) =>
                                setAmount1(e.target.value)
                            }
                            disabled={!isConnected}
                        />
                        <span className="token-label">TOKEN</span>
                    </div>

                    <button
                        className="btn btn-primary btn-full"
                        disabled={!isConnected || isLoading || !amount0 || !amount1}
                        onClick={() => void handleAdd()}>
                        {isLoading ? 'Processing…' : 'Add Liquidity'}
                    </button>
                </div>
            ) : (
                <div className="remove-form">
                    <div className="input-group">
                        <label htmlFor="lpAmount">LP Token Amount</label>
                        <input
                            id="lpAmount"
                            type="number"
                            min="0"
                            step="any"
                            placeholder="0.0"
                            value={lpAmount}
                            onChange={(e: ChangeEvent<HTMLInputElement>) =>
                                setLpAmount(e.target.value)
                            }
                            disabled={!isConnected}
                        />
                        <span className="token-label">OPFI-LP</span>
                    </div>

                    <button
                        className="btn btn-primary btn-full"
                        disabled={!isConnected || isLoading || !lpAmount}
                        onClick={() => void handleRemove()}>
                        {isLoading ? 'Processing…' : 'Remove Liquidity'}
                    </button>
                </div>
            )}

            {txId && (
                <p className="tx-success">
                    Transaction:{' '}
                    <a
                        href={`https://testnet-explorer.opnet.org/tx/${txId}`}
                        target="_blank"
                        rel="noreferrer">
                        {txId.slice(0, 16)}…
                    </a>
                </p>
            )}
        </div>
    );
}
