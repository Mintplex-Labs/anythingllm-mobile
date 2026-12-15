import * as RNFS from '@dr.pogodin/react-native-fs';
import { Buffer } from 'buffer';
import { loadLlamaModelInfo } from 'llama.rn';

/**
 * Draft files hold only the extra layers that help a larger model predict several tokens at once.
 * They are published as ordinary .gguf files, often next to the full model, but cannot run on their
 * own: llama.cpp accepts the file and then crashes the app natively, so this has to run before `initLlama`.
 */

/** Architectures that only exist as a draft for another model. */
const DRAFT_ARCHITECTURES = ['eagle3', 'dflash', 'gemma4-assistant'];

const CHUNK_BYTES = 1024 * 1024;
const GGUF_STRING = 8;
const GGUF_ARRAY = 9;
/** Byte size of each fixed-size GGUF value type. */
const GGUF_TYPE_BYTES: Record<number, number> = { 0: 1, 1: 1, 2: 2, 3: 2, 4: 4, 5: 4, 6: 4, 7: 1, 10: 8, 11: 8, 12: 8 };

/** Reads a file front to back in chunks, so a multi-GB model never has to be in memory. */
class ChunkedReader {
  private chunk = Buffer.alloc(0);
  private chunkStart = 0;
  private position = 0;

  constructor(private path: string) { }

  /** True when the next `bytes` are in memory. Lets hot loops skip the cost of an `await`. */
  has(bytes: number) {
    const offset = this.position - this.chunkStart;
    return offset >= 0 && offset + bytes <= this.chunk.length;
  }

  async load(bytes: number) {
    const data = await RNFS.read(this.path, Math.max(CHUNK_BYTES, bytes), this.position, 'base64');
    this.chunk = Buffer.from(data, 'base64');
    this.chunkStart = this.position;
    if (!this.has(bytes)) throw new Error('GGUF header ended early');
  }

  skip(bytes: number) {
    this.position += bytes;
  }

  u32() {
    const value = this.chunk.readUInt32LE(this.position - this.chunkStart);
    this.position += 4;
    return value;
  }

  u64() {
    const low = this.u32();
    return low + this.u32() * 2 ** 32;
  }

  text(bytes: number) {
    const start = this.position - this.chunkStart;
    this.position += bytes;
    return this.chunk.toString('latin1', start, start + bytes);
  }
}

/** Whether the file contains the model's first layer (`blk.0.*`). Walks the GGUF header, never the weights. */
async function hasFirstLayer(path: string): Promise<boolean> {
  const reader = new ChunkedReader(path);
  const skipString = async () => {
    if (!reader.has(8)) await reader.load(8);
    reader.skip(reader.u64());
  };

  await reader.load(24);
  if (reader.text(4) !== 'GGUF') throw new Error('Not a GGUF file');
  reader.skip(4); // version
  const tensorCount = reader.u64();
  const metadataCount = reader.u64();

  for (let i = 0; i < metadataCount; i++) {
    await skipString(); // key
    if (!reader.has(16)) await reader.load(16);
    const type = reader.u32();
    if (type === GGUF_STRING) {
      await skipString();
    } else if (type === GGUF_ARRAY) {
      const itemType = reader.u32();
      const length = reader.u64();
      if (itemType === GGUF_STRING) {
        for (let item = 0; item < length; item++) {
          if (!reader.has(8)) await reader.load(8);
          reader.skip(reader.u64());
        }
      } else {
        if (!GGUF_TYPE_BYTES[itemType]) throw new Error(`Unknown GGUF array type ${itemType}`);
        reader.skip(length * GGUF_TYPE_BYTES[itemType]);
      }
    } else {
      if (!GGUF_TYPE_BYTES[type]) throw new Error(`Unknown GGUF value type ${type}`);
      reader.skip(GGUF_TYPE_BYTES[type]);
    }
  }

  for (let i = 0; i < tensorCount; i++) {
    if (!reader.has(8)) await reader.load(8);
    const nameLength = reader.u64();
    if (!reader.has(nameLength + 4)) await reader.load(nameLength + 4);
    if (reader.text(nameLength).startsWith('blk.0.')) return true;
    reader.skip(reader.u32() * 8 + 12); // dimensions, type and data offset
  }
  return false;
}

/**
 * True when the file is a draft for a larger model and would crash llama.cpp if loaded by itself.
 * Any file we cannot read or are unsure about returns false, so it loads exactly as it would without this check.
 */
export async function isDraftModel(path: string): Promise<boolean> {
  try {
    const info = (await loadLlamaModelInfo(path)) as Record<string, unknown>;
    const architecture = String(info['general.architecture'] ?? '');
    if (DRAFT_ARCHITECTURES.includes(architecture)) return true;

    // Full models can carry prediction layers too. llama.cpp tells them apart by the missing first layer.
    if (!(Number(info[`${architecture}.nextn_predict_layers`]) > 0)) return false;
    return !(await hasFirstLayer(path));
  } catch (error) {
    console.warn('Could not check whether the model is a draft:', error);
    return false;
  }
}
