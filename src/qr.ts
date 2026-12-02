/**
 * A small QR code encoder: byte mode, error correction level M, versions 1–10
 * (up to 213 bytes), which is plenty for the phone-share link. Follows the
 * structure of Project Nayuki's reference implementation (MIT), cut down to
 * what that link needs.
 *
 * Returns the module grid, `true` for dark, without the quiet zone.
 */

// Level M, indexed by version (index 0 unused).
const ECC_CODEWORDS_PER_BLOCK = [-1, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26];
const NUM_ERROR_CORRECTION_BLOCKS = [-1, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5];
// Format bits for level M are 0b00.
const ECL_FORMAT_BITS = 0;
const MAX_VERSION = 10;

function numRawDataModules(ver: number): number {
	let result = (16 * ver + 128) * ver + 64;
	if (ver >= 2) {
		const numAlign = Math.floor(ver / 7) + 2;
		result -= (25 * numAlign - 10) * numAlign - 55;
		if (ver >= 7) result -= 36;
	}
	return result;
}

function numDataCodewords(ver: number): number {
	return (
		Math.floor(numRawDataModules(ver) / 8) -
		ECC_CODEWORDS_PER_BLOCK[ver] * NUM_ERROR_CORRECTION_BLOCKS[ver]
	);
}

// Reed–Solomon over GF(2^8) with the 0x11D polynomial.
function rsMultiply(x: number, y: number): number {
	let z = 0;
	for (let i = 7; i >= 0; i--) {
		z = (z << 1) ^ ((z >>> 7) * 0x11d);
		z ^= ((y >>> i) & 1) * x;
	}
	return z & 0xff;
}

function rsDivisor(degree: number): number[] {
	const result: number[] = new Array(degree - 1).fill(0);
	result.push(1);
	let root = 1;
	for (let i = 0; i < degree; i++) {
		for (let j = 0; j < result.length; j++) {
			result[j] = rsMultiply(result[j], root);
			if (j + 1 < result.length) result[j] ^= result[j + 1];
		}
		root = rsMultiply(root, 0x02);
	}
	return result;
}

function rsRemainder(data: number[], divisor: number[]): number[] {
	const result = divisor.map(() => 0);
	for (const b of data) {
		const factor = b ^ (result.shift() as number);
		result.push(0);
		divisor.forEach((coef, i) => (result[i] ^= rsMultiply(coef, factor)));
	}
	return result;
}

function alignmentPositions(ver: number): number[] {
	if (ver === 1) return [];
	const numAlign = Math.floor(ver / 7) + 2;
	const step = Math.floor((ver * 8 + numAlign * 3 + 5) / (numAlign * 4 - 4)) * 2;
	const result = [6];
	for (let pos = ver * 4 + 10; result.length < numAlign; pos -= step) result.splice(1, 0, pos);
	return result;
}

export function encodeQr(text: string): boolean[][] {
	const data = Array.from(new TextEncoder().encode(text));

	// Smallest version that fits: mode (4) + count (8 or 16) + data bits.
	let version = 1;
	for (; ; version++) {
		if (version > MAX_VERSION) throw new Error("Text too long for this QR encoder");
		const countBits = version <= 9 ? 8 : 16;
		if (4 + countBits + data.length * 8 <= numDataCodewords(version) * 8) break;
	}
	const size = version * 4 + 17;

	// Data bits, terminator and padding.
	const bits: number[] = [];
	const append = (val: number, len: number) => {
		for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1);
	};
	append(0b0100, 4);
	append(data.length, version <= 9 ? 8 : 16);
	for (const b of data) append(b, 8);
	const capacity = numDataCodewords(version) * 8;
	append(0, Math.min(4, capacity - bits.length));
	append(0, (8 - (bits.length % 8)) % 8);
	for (let pad = 0xec; bits.length < capacity; pad ^= 0xec ^ 0x11) append(pad, 8);
	const codewords: number[] = [];
	for (let i = 0; i < bits.length; i += 8) {
		let b = 0;
		for (let j = 0; j < 8; j++) b = (b << 1) | bits[i + j];
		codewords.push(b);
	}

	// Split into blocks, add error correction, interleave.
	const numBlocks = NUM_ERROR_CORRECTION_BLOCKS[version];
	const blockEccLen = ECC_CODEWORDS_PER_BLOCK[version];
	const rawCodewords = Math.floor(numRawDataModules(version) / 8);
	const numShortBlocks = numBlocks - (rawCodewords % numBlocks);
	const shortBlockLen = Math.floor(rawCodewords / numBlocks);
	const divisor = rsDivisor(blockEccLen);
	const blocks: number[][] = [];
	for (let i = 0, k = 0; i < numBlocks; i++) {
		const dat = codewords.slice(k, k + shortBlockLen - blockEccLen + (i < numShortBlocks ? 0 : 1));
		k += dat.length;
		const ecc = rsRemainder(dat, divisor);
		if (i < numShortBlocks) dat.push(0);
		blocks.push(dat.concat(ecc));
	}
	const allCodewords: number[] = [];
	for (let i = 0; i < blocks[0].length; i++) {
		blocks.forEach((block, j) => {
			if (i !== shortBlockLen - blockEccLen || j >= numShortBlocks) allCodewords.push(block[i]);
		});
	}

	// Function patterns.
	const modules: boolean[][] = Array.from({ length: size }, () => new Array(size).fill(false));
	const isFunction: boolean[][] = Array.from({ length: size }, () => new Array(size).fill(false));
	const setFunction = (x: number, y: number, dark: boolean) => {
		modules[y][x] = dark;
		isFunction[y][x] = true;
	};
	for (let i = 0; i < size; i++) {
		setFunction(6, i, i % 2 === 0);
		setFunction(i, 6, i % 2 === 0);
	}
	const drawFinder = (x: number, y: number) => {
		for (let dy = -4; dy <= 4; dy++) {
			for (let dx = -4; dx <= 4; dx++) {
				const dist = Math.max(Math.abs(dx), Math.abs(dy));
				const xx = x + dx;
				const yy = y + dy;
				if (xx >= 0 && xx < size && yy >= 0 && yy < size) setFunction(xx, yy, dist !== 2 && dist !== 4);
			}
		}
	};
	drawFinder(3, 3);
	drawFinder(size - 4, 3);
	drawFinder(3, size - 4);
	const align = alignmentPositions(version);
	const numAlign = align.length;
	for (let i = 0; i < numAlign; i++) {
		for (let j = 0; j < numAlign; j++) {
			if ((i === 0 && j === 0) || (i === 0 && j === numAlign - 1) || (i === numAlign - 1 && j === 0)) continue;
			for (let dy = -2; dy <= 2; dy++) {
				for (let dx = -2; dx <= 2; dx++) {
					setFunction(align[i] + dx, align[j] + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
				}
			}
		}
	}

	const drawFormatBits = (mask: number) => {
		const formatData = (ECL_FORMAT_BITS << 3) | mask;
		let rem = formatData;
		for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
		const bitsVal = ((formatData << 10) | rem) ^ 0x5412;
		const bit = (i: number) => ((bitsVal >>> i) & 1) !== 0;
		for (let i = 0; i <= 5; i++) setFunction(8, i, bit(i));
		setFunction(8, 7, bit(6));
		setFunction(8, 8, bit(7));
		setFunction(7, 8, bit(8));
		for (let i = 9; i < 15; i++) setFunction(14 - i, 8, bit(i));
		for (let i = 0; i < 8; i++) setFunction(size - 1 - i, 8, bit(i));
		for (let i = 8; i < 15; i++) setFunction(8, size - 15 + i, bit(i));
		setFunction(8, size - 8, true);
	};
	drawFormatBits(0); // reserves the format areas

	if (version >= 7) {
		let rem = version;
		for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
		const bitsVal = (version << 12) | rem;
		for (let i = 0; i < 18; i++) {
			const dark = ((bitsVal >>> i) & 1) !== 0;
			const a = size - 11 + (i % 3);
			const b = Math.floor(i / 3);
			setFunction(a, b, dark);
			setFunction(b, a, dark);
		}
	}

	// Data in the zigzag order.
	let bitIndex = 0;
	for (let right = size - 1; right >= 1; right -= 2) {
		if (right === 6) right = 5;
		for (let vert = 0; vert < size; vert++) {
			for (let j = 0; j < 2; j++) {
				const x = right - j;
				const upward = ((right + 1) & 2) === 0;
				const y = upward ? size - 1 - vert : vert;
				if (!isFunction[y][x] && bitIndex < allCodewords.length * 8) {
					modules[y][x] = ((allCodewords[bitIndex >>> 3] >>> (7 - (bitIndex & 7))) & 1) !== 0;
					bitIndex++;
				}
			}
		}
	}

	const applyMask = (mask: number) => {
		for (let y = 0; y < size; y++) {
			for (let x = 0; x < size; x++) {
				let invert: boolean;
				switch (mask) {
					case 0: invert = (x + y) % 2 === 0; break;
					case 1: invert = y % 2 === 0; break;
					case 2: invert = x % 3 === 0; break;
					case 3: invert = (x + y) % 3 === 0; break;
					case 4: invert = (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0; break;
					case 5: invert = ((x * y) % 2) + ((x * y) % 3) === 0; break;
					case 6: invert = (((x * y) % 2) + ((x * y) % 3)) % 2 === 0; break;
					default: invert = (((x + y) % 2) + ((x * y) % 3)) % 2 === 0; break;
				}
				if (!isFunction[y][x] && invert) modules[y][x] = !modules[y][x];
			}
		}
	};

	// Pick the mask with the lowest penalty.
	const penalty = (): number => {
		let result = 0;
		const finderLike = (line: boolean[]) => {
			let count = 0;
			const s = line.map((v) => (v ? "1" : "0")).join("");
			for (const pattern of ["10111010000", "00001011101"]) {
				let idx = s.indexOf(pattern);
				while (idx !== -1) {
					count++;
					idx = s.indexOf(pattern, idx + 1);
				}
			}
			return count;
		};
		for (let i = 0; i < size; i++) {
			const row = modules[i];
			const col = modules.map((r) => r[i]);
			for (const line of [row, col]) {
				let runColor = line[0];
				let run = 1;
				for (let k = 1; k <= size; k++) {
					if (k < size && line[k] === runColor) {
						run++;
					} else {
						if (run >= 5) result += 3 + (run - 5);
						if (k < size) {
							runColor = line[k];
							run = 1;
						}
					}
				}
				result += finderLike(line) * 40;
			}
		}
		for (let y = 0; y < size - 1; y++) {
			for (let x = 0; x < size - 1; x++) {
				const c = modules[y][x];
				if (c === modules[y][x + 1] && c === modules[y + 1][x] && c === modules[y + 1][x + 1]) result += 3;
			}
		}
		let dark = 0;
		for (const row of modules) for (const v of row) if (v) dark++;
		const total = size * size;
		const k = Math.ceil(Math.abs(dark * 20 - total * 10) / total) - 1;
		result += k * 10;
		return result;
	};

	let bestMask = 0;
	let bestPenalty = Infinity;
	for (let mask = 0; mask < 8; mask++) {
		applyMask(mask);
		drawFormatBits(mask);
		const p = penalty();
		if (p < bestPenalty) {
			bestPenalty = p;
			bestMask = mask;
		}
		applyMask(mask); // undo (XOR)
	}
	applyMask(bestMask);
	drawFormatBits(bestMask);
	return modules;
}
