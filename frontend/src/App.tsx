import { useState } from 'react';
import { WalletConnect } from './components/WalletConnect';
import { SwapPanel } from './components/SwapPanel';
import { LiquidityPanel } from './components/LiquidityPanel';
import './styles.css';

// ─── Types ────────────────────────────────────────────────────────────────────

type ActiveTab = 'swap' | 'liquidity';

// ─── App ──────────────────────────────────────────────────────────────────────

export function App(): JSX.Element {
    const [activeTab, setActiveTab] = useState<ActiveTab>('swap');

    return (
        <div className="app">
            <header className="app-header">
                <div className="logo">
                    <span className="logo-icon">◈</span>
                    <span className="logo-text">OpFi</span>
                    <span className="logo-sub">Bitcoin DEX</span>
                </div>
                <nav className="main-nav">
                    <button
                        className={`nav-btn ${activeTab === 'swap' ? 'active' : ''}`}
                        onClick={() => setActiveTab('swap')}>
                        Swap
                    </button>
                    <button
                        className={`nav-btn ${activeTab === 'liquidity' ? 'active' : ''}`}
                        onClick={() => setActiveTab('liquidity')}>
                        Liquidity
                    </button>
                </nav>
                <WalletConnect />
            </header>

            <main className="app-main">
                {activeTab === 'swap' ? <SwapPanel /> : <LiquidityPanel />}
            </main>

            <footer className="app-footer">
                <p>
                    OpFi DEX — built on{' '}
                    <a
                        href="https://opnet.org"
                        target="_blank"
                        rel="noreferrer">
                        OPNet
                    </a>{' '}
                    · Bitcoin L1
                </p>
            </footer>
        </div>
    );
}
