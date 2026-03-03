import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { WalletConnectProvider } from '@btc-vision/walletconnect';
import { networks } from '@btc-vision/bitcoin';
import { App } from './App';

const rootElement = document.getElementById('root');
if (!rootElement) throw new Error('Root element #root not found');

createRoot(rootElement).render(
    <StrictMode>
        <WalletConnectProvider
            defaultNetwork={networks.opnetTestnet}
            supportedWallets={['op_wallet']}>
            <App />
        </WalletConnectProvider>
    </StrictMode>,
);
