import { type ChangeEvent, useCallback, useState } from 'react';
import { useOpNet } from '../hooks/useOpNet';
import { useSwap, withSlippage } from '../hooks/useSwap';
import { getAddresses } from '../config/contracts';

// ─── Types ────────────────────────────────────────────────────────────────────

interface TokenPair {
    readonly tokenIn: string;
    readonly tokenOut: string;
}

// ─── Component ────────────────────────────────────────────────────────────────

/**
 * SwapPanel — lets users swap two OP20 tokens on OpFi.
 *
 * 1. User enters amountIn
 * 2. Quote is fetched via simulateSwap (no tx yet)
 * 3. User clicks Swap → approve + executeSwap
 */
export function SwapPanel(): JSX.Element {
    const { network, walletAddress, isConnected } = useOpNet();
    const { quote, isSimulating, isSwapping, error, simulateSwap, executeSwap } = useSwap();

    const [amountIn, setAmountIn] = useState<string>('');
    const [txId, setTxId] = useState<string | null>(null);
    const [pair, setPair] = useState<TokenPair | null>(null);

    // Lazy-load addresses only when network is available
    const tryGetPair = useCallback((): TokenPair | null => {
        try {
            const addrs = getAddresses(network);
            return { tokenIn: addrs.token, tokenOut: addrs.factory }; // placeholder pair
        } catch {
            return null;
        }
    }, [network]);

    const handleAmountChange = useCallback(
        async (e: ChangeEvent<HTMLInputElement>): Promise<void> => {
            const raw = e.target.value;
            setAmountIn(raw);
            setTxId(null);

            const parsed = parseFloat(raw);
            if (!isConnected || !walletAddress || isNaN(parsed) || parsed <= 0) return;

            const currentPair = tryGetPair();
            if (!currentPair) return;

            setPair(currentPair);
            const amountInWei = BigInt(Math.floor(parsed * 1e18));
            await simulateSwap(currentPair.tokenIn, currentPair.tokenOut, amountInWei);
        },
        [isConnected, walletAddress, simulateSwap, tryGetPair],
    );

    const handleSwap = useCallback(async (): Promise<void> => {
        if (!pair || !quote || !walletAddress) return;

        const amountInWei = BigInt(Math.floor(parseFloat(amountIn) * 1e18));
        const amountOutMin = withSlippage(quote.amountOut);

        const id = await executeSwap(pair.tokenIn, pair.tokenOut, amountInWei, amountOutMin);
        if (id) {
            setTxId(id);
            setAmountIn('');
        }
    }, [pair, quote, walletAddress, amountIn, executeSwap]);

    const canSwap =
        isConnected && quote !== null && amountIn !== '' && !isSimulating && !isSwapping;

    return (
        <div className="panel swap-panel">
            <h2>Swap</h2>

            {error && <div className="error-banner">{error}</div>}

            <div className="input-group">
                <label htmlFor="amountIn">You Pay</label>
                <input
                    id="amountIn"
                    type="number"
                    min="0"
                    step="any"
                    placeholder="0.0"
                    value={amountIn}
                    onChange={(e) => void handleAmountChange(e)}
                    disabled={!isConnected}
                />
                <span className="token-label">OPFI</span>
            </div>

            {isSimulating && <p className="hint">Simulating…</p>}

            {quote && (
                <div className="quote-box">
                    <div className="quote-row">
                        <span>You Receive (est.)</span>
                        <span>
                            {(Number(quote.amountOut) / 1e18).toFixed(6)}{' '}
                            <span className="token-label">TOKEN</span>
                        </span>
                    </div>
                    <div className="quote-row">
                        <span>Price Impact</span>
                        <span className={quote.priceImpact > 5 ? 'danger' : ''}>
                            {quote.priceImpact.toFixed(2)}%
                        </span>
                    </div>
                    <div className="quote-row">
                        <span>Min. Received (1% slippage)</span>
                        <span>
                            {(Number(withSlippage(quote.amountOut)) / 1e18).toFixed(6)}
                        </span>
                    </div>
                </div>
            )}

            <button
                className="btn btn-primary btn-full"
                disabled={!canSwap}
                onClick={() => void handleSwap()}>
                {isSwapping ? 'Swapping…' : isConnected ? 'Swap' : 'Connect Wallet'}
            </button>

            {txId && (
                <p className="tx-success">
                    Transaction sent:{' '}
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
