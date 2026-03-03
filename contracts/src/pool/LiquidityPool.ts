import { u256 } from '@btc-vision/as-bignum/assembly';
import {
    Address,
    Blockchain,
    BytesWriter,
    Calldata,
    OP20,
    OP20InitParameters,
    Revert,
    SafeMath,
    StoredString,
    StoredU256,
} from '@btc-vision/btc-runtime/runtime';

// @method, @returns, @emit, @final, ABIDataTypes are transform-injected globals — no import needed.

// ─── Constants ────────────────────────────────────────────────────────────────

const MINIMUM_LIQUIDITY: u256 = u256.fromU32(1000);
const FEE_NUMERATOR: u256 = u256.fromU32(997); // 0.3% fee → 99.7% of input
const FEE_DENOMINATOR: u256 = u256.fromU32(1000);

// ─── Helpers ─────────────────────────────────────────────────────────────────

/**
 * Integer square root using Newton's method (u256).
 * Returns floor(sqrt(n)).
 */
function sqrt256(n: u256): u256 {
    if (n == u256.Zero) return u256.Zero;
    let x: u256 = n;
    let y: u256 = SafeMath.add(SafeMath.div(n, u256.fromU32(2)), u256.One);
    while (u256.lt(y, x)) {
        x = y;
        y = SafeMath.div(SafeMath.add(SafeMath.div(n, y), y), u256.fromU32(2));
    }
    return x;
}

/**
 * Returns the smaller of two u256 values.
 */
function min256(a: u256, b: u256): u256 {
    return u256.lt(a, b) ? a : b;
}

// ─── Contract ─────────────────────────────────────────────────────────────────

/**
 * LiquidityPool — constant-product AMM (x · y = k) with 0.3% swap fee.
 *
 * This contract also IS the LP token (extends OP20).
 *
 * Flow for external callers:
 *  1. addLiquidity  → caller must pre-approve this pool to spend tokenA & tokenB
 *  2. swap          → caller must pre-approve this pool to spend tokenIn
 *  3. removeLiquidity → caller transfers LP tokens to pool address first, then calls burn(to)
 *
 * Cross-contract token calls use Blockchain.call() — the OPNet runtime's
 * low-level cross-contract invocation primitive.
 */
@final
export class LiquidityPool extends OP20 {
    // ── Storage pointers (declared first, before any StoredX instantiation) ──

    private readonly token0StrPointer: u16 = Blockchain.nextPointer;
    private readonly token1StrPointer: u16 = Blockchain.nextPointer;
    private readonly factoryStrPointer: u16 = Blockchain.nextPointer;
    private readonly reserve0Pointer: u16 = Blockchain.nextPointer;
    private readonly reserve1Pointer: u16 = Blockchain.nextPointer;
    private readonly kLastPointer: u16 = Blockchain.nextPointer;

    // ── Storage instances ──────────────────────────────────────────────────────

    private readonly _token0Str: StoredString = new StoredString(this.token0StrPointer, '');
    private readonly _token1Str: StoredString = new StoredString(this.token1StrPointer, '');
    private readonly _factoryStr: StoredString = new StoredString(this.factoryStrPointer, '');
    private readonly _reserve0: StoredU256 = new StoredU256(this.reserve0Pointer, u256.Zero);
    private readonly _reserve1: StoredU256 = new StoredU256(this.reserve1Pointer, u256.Zero);
    private readonly _kLast: StoredU256 = new StoredU256(this.kLastPointer, u256.Zero);

    // ── Selectors ─────────────────────────────────────────────────────────────

    private readonly addLiquiditySelector: u32 = encodeSelector(
        'addLiquidity(address,address,uint256,uint256,address)',
    );
    private readonly swapSelector: u32 = encodeSelector(
        'swap(uint256,uint256,address)',
    );
    private readonly removeLiquiditySelector: u32 = encodeSelector(
        'removeLiquidity(uint256,uint256,uint256,address)',
    );
    private readonly getReservesSelector: u32 = encodeSelector('getReserves()');
    private readonly token0Selector: u32 = encodeSelector('token0()');
    private readonly token1Selector: u32 = encodeSelector('token1()');

    public constructor() {
        super();
    }

    // ─── Deployment ───────────────────────────────────────────────────────────

    /**
     * Called once at deployment.
     * Calldata: tokenA (address), tokenB (address)
     */
    public override onDeployment(calldata: Calldata): void {
        const tokenA: Address = calldata.readAddress();
        const tokenB: Address = calldata.readAddress();

        // Sort tokens for canonical ordering (lower string first)
        const strA: string = tokenA.toString();
        const strB: string = tokenB.toString();
        const sorted: bool = strA < strB;

        this._token0Str.set(sorted ? strA : strB);
        this._token1Str.set(sorted ? strB : strA);
        this._factoryStr.set(Blockchain.tx.sender.toString());

        // LP token is named after the pair
        this.instantiate(new OP20InitParameters(u256.Max, 18, 'OpFi LP', 'OPFI-LP'));
    }

    // ─── View: token0 ─────────────────────────────────────────────────────────

    @method()
    @returns({ name: 'token0', type: ABIDataTypes.ADDRESS })
    public token0(_calldata: Calldata): BytesWriter {
        const response = new BytesWriter(33);
        response.writeAddress(Address.fromString(this._token0Str.get()));
        return response;
    }

    // ─── View: token1 ─────────────────────────────────────────────────────────

    @method()
    @returns({ name: 'token1', type: ABIDataTypes.ADDRESS })
    public token1(_calldata: Calldata): BytesWriter {
        const response = new BytesWriter(33);
        response.writeAddress(Address.fromString(this._token1Str.get()));
        return response;
    }

    // ─── View: getReserves ────────────────────────────────────────────────────

    @method()
    @returns(
        { name: 'reserve0', type: ABIDataTypes.UINT256 },
        { name: 'reserve1', type: ABIDataTypes.UINT256 },
    )
    public getReserves(_calldata: Calldata): BytesWriter {
        const response = new BytesWriter(64);
        response.writeU256(this._reserve0.get());
        response.writeU256(this._reserve1.get());
        return response;
    }

    // ─── addLiquidity ─────────────────────────────────────────────────────────

    /**
     * Add liquidity to the pool. Caller must have pre-approved this contract
     * to spend at least `amount0Desired` of token0 and `amount1Desired` of token1.
     *
     * @param calldata {
     *   tokenA: address,      — must match one of the pool tokens
     *   tokenB: address,      — must match the other pool token
     *   amount0Desired: uint256,
     *   amount1Desired: uint256,
     *   to: address           — receives LP tokens
     * }
     */
    @method(
        { name: 'tokenA', type: ABIDataTypes.ADDRESS },
        { name: 'tokenB', type: ABIDataTypes.ADDRESS },
        { name: 'amount0Desired', type: ABIDataTypes.UINT256 },
        { name: 'amount1Desired', type: ABIDataTypes.UINT256 },
        { name: 'to', type: ABIDataTypes.ADDRESS },
    )
    @returns({ name: 'liquidity', type: ABIDataTypes.UINT256 })
    @emit('Mint')
    public addLiquidity(calldata: Calldata): BytesWriter {
        const tokenA: Address = calldata.readAddress();
        const tokenB: Address = calldata.readAddress();
        const amount0Desired: u256 = calldata.readU256();
        const amount1Desired: u256 = calldata.readU256();
        const to: Address = calldata.readAddress();

        const tok0: Address = Address.fromString(this._token0Str.get());
        const tok1: Address = Address.fromString(this._token1Str.get());

        // Resolve which provided token maps to token0/token1
        const aIsToken0: bool = tokenA.toString() == tok0.toString();
        const amount0: u256 = aIsToken0 ? amount0Desired : amount1Desired;
        const amount1: u256 = aIsToken0 ? amount1Desired : amount0Desired;

        if (!aIsToken0 && tokenA.toString() != tok1.toString()) {
            throw new Revert('LiquidityPool: invalid tokenA');
        }
        if (amount0 == u256.Zero || amount1 == u256.Zero) {
            throw new Revert('LiquidityPool: zero amount');
        }

        const reserve0: u256 = this._reserve0.get();
        const reserve1: u256 = this._reserve1.get();
        const totalSup: u256 = this.totalSupply.get();

        // Compute optimal amounts if reserves exist
        let actual0: u256 = amount0;
        let actual1: u256 = amount1;
        if (reserve0 != u256.Zero && reserve1 != u256.Zero) {
            const optimal1: u256 = SafeMath.div(SafeMath.mul(amount0, reserve1), reserve0);
            if (u256.le(optimal1, amount1)) {
                actual1 = optimal1;
            } else {
                const optimal0: u256 = SafeMath.div(SafeMath.mul(amount1, reserve0), reserve1);
                actual0 = optimal0;
            }
        }

        // Pull tokens from caller into pool via cross-contract transferFrom
        this._callTransferFrom(tok0, Blockchain.tx.sender, actual0);
        this._callTransferFrom(tok1, Blockchain.tx.sender, actual1);

        // Compute LP tokens to mint
        let liquidity: u256;
        if (totalSup == u256.Zero) {
            const product: u256 = SafeMath.mul(actual0, actual1);
            const sqrtProduct: u256 = sqrt256(product);
            if (u256.le(sqrtProduct, MINIMUM_LIQUIDITY)) {
                throw new Revert('LiquidityPool: insufficient first liquidity');
            }
            liquidity = SafeMath.sub(sqrtProduct, MINIMUM_LIQUIDITY);
            // Permanently lock MINIMUM_LIQUIDITY to address(0) to seed the pool
            this._mint(Address.dead(), MINIMUM_LIQUIDITY);
        } else {
            const liq0: u256 = SafeMath.div(SafeMath.mul(actual0, totalSup), reserve0);
            const liq1: u256 = SafeMath.div(SafeMath.mul(actual1, totalSup), reserve1);
            liquidity = min256(liq0, liq1);
        }

        if (liquidity == u256.Zero) {
            throw new Revert('LiquidityPool: insufficient liquidity minted');
        }

        this._mint(to, liquidity);
        this._updateReserves(
            SafeMath.add(reserve0, actual0),
            SafeMath.add(reserve1, actual1),
        );

        const response = new BytesWriter(32);
        response.writeU256(liquidity);
        return response;
    }

    // ─── swap ─────────────────────────────────────────────────────────────────

    /**
     * Swap exact tokenIn for tokenOut. Caller must have pre-approved this
     * contract to spend `amountIn` of `tokenIn`.
     *
     * @param calldata {
     *   amountIn: uint256,
     *   amountOutMin: uint256,   — slippage protection
     *   tokenIn: address         — must be token0 or token1
     * }
     * @returns { amountOut: uint256 }
     */
    @method(
        { name: 'amountIn', type: ABIDataTypes.UINT256 },
        { name: 'amountOutMin', type: ABIDataTypes.UINT256 },
        { name: 'tokenIn', type: ABIDataTypes.ADDRESS },
        { name: 'to', type: ABIDataTypes.ADDRESS },
    )
    @returns({ name: 'amountOut', type: ABIDataTypes.UINT256 })
    @emit('Swap')
    public swap(calldata: Calldata): BytesWriter {
        const amountIn: u256 = calldata.readU256();
        const amountOutMin: u256 = calldata.readU256();
        const tokenIn: Address = calldata.readAddress();
        const to: Address = calldata.readAddress();

        if (amountIn == u256.Zero) {
            throw new Revert('LiquidityPool: zero amountIn');
        }

        const tok0Str: string = this._token0Str.get();
        const tok1Str: string = this._token1Str.get();
        const tokenInStr: string = tokenIn.toString();

        const isToken0In: bool = tokenInStr == tok0Str;
        if (!isToken0In && tokenInStr != tok1Str) {
            throw new Revert('LiquidityPool: invalid tokenIn');
        }

        const tok0: Address = Address.fromString(tok0Str);
        const tok1: Address = Address.fromString(tok1Str);
        const tokenOut: Address = isToken0In ? tok1 : tok0;

        const reserveIn: u256 = isToken0In ? this._reserve0.get() : this._reserve1.get();
        const reserveOut: u256 = isToken0In ? this._reserve1.get() : this._reserve0.get();

        if (reserveIn == u256.Zero || reserveOut == u256.Zero) {
            throw new Revert('LiquidityPool: insufficient liquidity');
        }

        // Uniswap V2 formula with 0.3% fee
        const amountInWithFee: u256 = SafeMath.mul(amountIn, FEE_NUMERATOR);
        const numerator: u256 = SafeMath.mul(amountInWithFee, reserveOut);
        const denominator: u256 = SafeMath.add(
            SafeMath.mul(reserveIn, FEE_DENOMINATOR),
            amountInWithFee,
        );
        const amountOut: u256 = SafeMath.div(numerator, denominator);

        if (amountOut == u256.Zero) {
            throw new Revert('LiquidityPool: zero output');
        }
        if (u256.lt(amountOut, amountOutMin)) {
            throw new Revert('LiquidityPool: slippage exceeded');
        }

        // Pull tokenIn from caller
        this._callTransferFrom(tokenIn, Blockchain.tx.sender, amountIn);

        // Push tokenOut to recipient
        this._callTransfer(tokenOut, to, amountOut);

        // Update reserves
        const newReserveIn: u256 = SafeMath.add(reserveIn, amountIn);
        const newReserveOut: u256 = SafeMath.sub(reserveOut, amountOut);
        if (isToken0In) {
            this._updateReserves(newReserveIn, newReserveOut);
        } else {
            this._updateReserves(newReserveOut, newReserveIn);
        }

        const response = new BytesWriter(32);
        response.writeU256(amountOut);
        return response;
    }

    // ─── removeLiquidity ──────────────────────────────────────────────────────

    /**
     * Burn LP tokens and receive the underlying tokens back.
     * Caller must transfer LP tokens to this pool address first, then call this.
     *
     * @param calldata {
     *   liquidity: uint256,
     *   amount0Min: uint256,
     *   amount1Min: uint256,
     *   to: address
     * }
     */
    @method(
        { name: 'liquidity', type: ABIDataTypes.UINT256 },
        { name: 'amount0Min', type: ABIDataTypes.UINT256 },
        { name: 'amount1Min', type: ABIDataTypes.UINT256 },
        { name: 'to', type: ABIDataTypes.ADDRESS },
    )
    @returns(
        { name: 'amount0', type: ABIDataTypes.UINT256 },
        { name: 'amount1', type: ABIDataTypes.UINT256 },
    )
    @emit('Burn')
    public removeLiquidity(calldata: Calldata): BytesWriter {
        const liquidity: u256 = calldata.readU256();
        const amount0Min: u256 = calldata.readU256();
        const amount1Min: u256 = calldata.readU256();
        const to: Address = calldata.readAddress();

        if (liquidity == u256.Zero) {
            throw new Revert('LiquidityPool: zero liquidity');
        }

        const totalSup: u256 = this.totalSupply.get();
        if (u256.lt(totalSup, liquidity)) {
            throw new Revert('LiquidityPool: insufficient total supply');
        }

        const reserve0: u256 = this._reserve0.get();
        const reserve1: u256 = this._reserve1.get();

        // Pro-rata share of each reserve
        const amount0: u256 = SafeMath.div(SafeMath.mul(liquidity, reserve0), totalSup);
        const amount1: u256 = SafeMath.div(SafeMath.mul(liquidity, reserve1), totalSup);

        if (amount0 == u256.Zero || amount1 == u256.Zero) {
            throw new Revert('LiquidityPool: insufficient liquidity burned');
        }
        if (u256.lt(amount0, amount0Min)) {
            throw new Revert('LiquidityPool: amount0 below minimum');
        }
        if (u256.lt(amount1, amount1Min)) {
            throw new Revert('LiquidityPool: amount1 below minimum');
        }

        // Burn LP tokens from caller
        this._burn(Blockchain.tx.sender, liquidity);

        const tok0: Address = Address.fromString(this._token0Str.get());
        const tok1: Address = Address.fromString(this._token1Str.get());

        // Return underlying tokens
        this._callTransfer(tok0, to, amount0);
        this._callTransfer(tok1, to, amount1);

        this._updateReserves(
            SafeMath.sub(reserve0, amount0),
            SafeMath.sub(reserve1, amount1),
        );

        const response = new BytesWriter(64);
        response.writeU256(amount0);
        response.writeU256(amount1);
        return response;
    }

    // ─── callMethod ───────────────────────────────────────────────────────────

    public override callMethod(calldata: Calldata): BytesWriter {
        const selector: u32 = calldata.readSelector();
        switch (selector) {
            case this.addLiquiditySelector:
                return this.addLiquidity(calldata);
            case this.swapSelector:
                return this.swap(calldata);
            case this.removeLiquiditySelector:
                return this.removeLiquidity(calldata);
            case this.getReservesSelector:
                return this.getReserves(calldata);
            case this.token0Selector:
                return this.token0(calldata);
            case this.token1Selector:
                return this.token1(calldata);
            default:
                return super.callMethod(calldata);
        }
    }

    // ─── Internal helpers ─────────────────────────────────────────────────────

    /**
     * Update stored reserves and kLast.
     */
    private _updateReserves(reserve0: u256, reserve1: u256): void {
        this._reserve0.set(reserve0);
        this._reserve1.set(reserve1);
        this._kLast.set(SafeMath.mul(reserve0, reserve1));
    }

    /**
     * Cross-contract transferFrom call on an OP20 token.
     * Transfers `amount` of `token` from `from` to this pool contract.
     *
     * The OPNet runtime exposes Blockchain.call(address, calldataBytes)
     * for low-level cross-contract invocation.
     */
    private _callTransferFrom(token: Address, from: Address, amount: u256): void {
        // Encode: transferFrom(address from, address to, uint256 amount)
        const writer = new BytesWriter(4 + 33 + 33 + 32);
        writer.writeSelector(encodeSelector('transferFrom(address,address,uint256)'));
        writer.writeAddress(from);
        writer.writeAddress(Blockchain.contractAddress);
        writer.writeU256(amount);

        const success: bool = Blockchain.call(token, writer.getBuffer());
        if (!success) {
            throw new Revert('LiquidityPool: transferFrom failed');
        }
    }

    /**
     * Cross-contract transfer call on an OP20 token.
     * Transfers `amount` of `token` held by this pool to `to`.
     */
    private _callTransfer(token: Address, to: Address, amount: u256): void {
        // Encode: transfer(address to, uint256 amount)
        const writer = new BytesWriter(4 + 33 + 32);
        writer.writeSelector(encodeSelector('transfer(address,uint256)'));
        writer.writeAddress(to);
        writer.writeU256(amount);

        const success: bool = Blockchain.call(token, writer.getBuffer());
        if (!success) {
            throw new Revert('LiquidityPool: transfer failed');
        }
    }
}
