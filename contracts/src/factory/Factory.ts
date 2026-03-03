import { u256 } from '@btc-vision/as-bignum/assembly';
import {
    Address,
    Blockchain,
    BytesWriter,
    Calldata,
    OP_NET,
    Revert,
    SafeMath,
    StoredMapU256,
    StoredU256,
    StoredString,
} from '@btc-vision/btc-runtime/runtime';

// @method, @returns, @emit, @final, ABIDataTypes are transform-injected globals — no import needed.

/**
 * Factory — pool registry for the OpFi DEX.
 *
 * After deploying each LiquidityPool WASM separately, the deployer calls
 * registerPool() to record the canonical (tokenA, tokenB) → poolAddress mapping.
 * Pool lookup is order-independent.
 */
@final
export class Factory extends OP_NET {
    // ── Storage pointers ──────────────────────────────────────────────────────

    private readonly poolMapPointer: u16 = Blockchain.nextPointer;
    private readonly poolCountPointer: u16 = Blockchain.nextPointer;

    // ── Storage instances ─────────────────────────────────────────────────────

    /**
     * Maps pairKey(token0, token1) → pool address stored as u256.
     * The key is hash(token0_str + token1_str) where tokens are sorted.
     */
    private readonly _pools: StoredMapU256 = new StoredMapU256(this.poolMapPointer);
    private readonly _poolCount: StoredU256 = new StoredU256(this.poolCountPointer, u256.Zero);

    // ── Selectors ─────────────────────────────────────────────────────────────

    private readonly registerPoolSelector: u32 = encodeSelector(
        'registerPool(address,address,address)',
    );
    private readonly getPoolSelector: u32 = encodeSelector('getPool(address,address)');
    private readonly poolCountSelector: u32 = encodeSelector('poolCount()');

    public constructor() {
        super();
    }

    // ─── onDeployment ──────────────────────────────────────────────────────────

    public override onDeployment(_calldata: Calldata): void {
        // Factory storage defaults to zero — nothing to initialise.
    }

    // ─── registerPool ──────────────────────────────────────────────────────────

    /**
     * Register a newly deployed LiquidityPool contract.
     * Only the contract deployer may call this.
     *
     * @param calldata { tokenA: address, tokenB: address, pool: address }
     * @returns { success: bool }
     */
    @method(
        { name: 'tokenA', type: ABIDataTypes.ADDRESS },
        { name: 'tokenB', type: ABIDataTypes.ADDRESS },
        { name: 'pool', type: ABIDataTypes.ADDRESS },
    )
    @returns({ name: 'success', type: ABIDataTypes.BOOL })
    @emit('PoolCreated')
    public registerPool(calldata: Calldata): BytesWriter {
        this.onlyDeployer(Blockchain.tx.sender);

        const tokenA: Address = calldata.readAddress();
        const tokenB: Address = calldata.readAddress();
        const pool: Address = calldata.readAddress();

        const key: u256 = this._pairKey(tokenA, tokenB);

        const existing: u256 = this._pools.get(key);
        if (existing != u256.Zero) {
            throw new Revert('Factory: pool already registered');
        }

        // Encode pool address as u256 via its numeric hash
        const poolVal: u256 = this._addrHash(pool);
        this._pools.set(key, poolVal);
        this._poolCount.set(SafeMath.add(this._poolCount.get(), u256.One));

        const response = new BytesWriter(1);
        response.writeBoolean(true);
        return response;
    }

    // ─── getPool ───────────────────────────────────────────────────────────────

    /**
     * Look up a pool by its two tokens (order-independent).
     *
     * @param calldata { tokenA: address, tokenB: address }
     * @returns { pool: u256 }  — u256.Zero if not registered
     */
    @method(
        { name: 'tokenA', type: ABIDataTypes.ADDRESS },
        { name: 'tokenB', type: ABIDataTypes.ADDRESS },
    )
    @returns({ name: 'poolHash', type: ABIDataTypes.UINT256 })
    public getPool(calldata: Calldata): BytesWriter {
        const tokenA: Address = calldata.readAddress();
        const tokenB: Address = calldata.readAddress();

        const key: u256 = this._pairKey(tokenA, tokenB);
        const poolHash: u256 = this._pools.get(key);

        const response = new BytesWriter(32);
        response.writeU256(poolHash);
        return response;
    }

    // ─── poolCount ─────────────────────────────────────────────────────────────

    @method()
    @returns({ name: 'count', type: ABIDataTypes.UINT256 })
    public poolCount(_calldata: Calldata): BytesWriter {
        const response = new BytesWriter(32);
        response.writeU256(this._poolCount.get());
        return response;
    }

    // ─── callMethod ───────────────────────────────────────────────────────────

    public override callMethod(calldata: Calldata): BytesWriter {
        const selector: u32 = calldata.readSelector();
        switch (selector) {
            case this.registerPoolSelector:
                return this.registerPool(calldata);
            case this.getPoolSelector:
                return this.getPool(calldata);
            case this.poolCountSelector:
                return this.poolCount(calldata);
            default:
                return super.callMethod(calldata);
        }
    }

    // ─── Internal helpers ─────────────────────────────────────────────────────

    /**
     * Canonical pair key: deterministic, order-independent.
     * Sort token addresses lexicographically, then hash(token0 + token1).
     */
    private _pairKey(tokenA: Address, tokenB: Address): u256 {
        const strA: string = tokenA.toString();
        const strB: string = tokenB.toString();
        // Sort so (A,B) and (B,A) produce the same key
        const combined: string = strA < strB ? strA + strB : strB + strA;
        return this._hashString(combined);
    }

    /**
     * Simple deterministic hash of a string into a u256.
     * Uses djb2-style accumulation over char codes.
     */
    private _hashString(s: string): u256 {
        let hash: u256 = u256.fromU32(5381);
        const factor: u256 = u256.fromU32(33);
        for (let i: i32 = 0; i < s.length; i++) {
            const code: u256 = u256.fromU32(s.charCodeAt(i) as u32);
            hash = SafeMath.add(SafeMath.mul(hash, factor), code);
        }
        return hash;
    }

    /**
     * Encode an Address as a deterministic u256 hash for storage.
     */
    private _addrHash(addr: Address): u256 {
        return this._hashString(addr.toString());
    }
}
