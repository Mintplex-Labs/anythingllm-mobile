jest.mock('@dr.pogodin/react-native-fs', () => ({ read: jest.fn() }));
jest.mock('llama.rn', () => ({ loadLlamaModelInfo: jest.fn() }));

import * as RNFS from '@dr.pogodin/react-native-fs';
import { loadLlamaModelInfo } from 'llama.rn';
import { isDraftModel } from '@/utils/models/draftModel';

const u32 = (value: number) => { const b = Buffer.alloc(4); b.writeUInt32LE(value); return b; };
const u64 = (value: number) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(value)); return b; };
const str = (value: string) => Buffer.concat([u64(Buffer.byteLength(value)), Buffer.from(value)]);

/** A GGUF header with a tokenizer large enough to span several read chunks. */
function gguf(tensors: string[]) {
  const tokens = Array.from({ length: 150_000 }, (_, i) => str(`blk.0.token${i}é`));
  return Buffer.concat([
    Buffer.from('GGUF'), u32(3), u64(tensors.length), u64(4),
    str('general.architecture'), u32(8), str('qwen35'),
    str('qwen35.block_count'), u32(4), u32(65),
    str('tokenizer.ggml.tokens'), u32(9), u32(8), u64(tokens.length), ...tokens,
    str('tokenizer.ggml.token_type'), u32(9), u32(5), u64(600_000), Buffer.alloc(2_400_000),
    ...tensors.map(name => Buffer.concat([str(name), u32(2), u64(8), u64(8), u32(0), u64(0)])),
  ]);
}

function mockFile(info: Record<string, unknown>, file = Buffer.alloc(0)) {
  (loadLlamaModelInfo as jest.Mock).mockResolvedValue(info);
  (RNFS.read as jest.Mock).mockReset().mockImplementation(async (_path, length, position) =>
    file.subarray(position, position + length).toString('base64'));
}

const MTP = { 'general.architecture': 'qwen35', 'qwen35.nextn_predict_layers': '1' };

describe('isDraftModel', () => {
  it('flags a file that only has the prediction layer', async () => {
    mockFile(MTP, gguf(['output_norm.weight', 'blk.64.attn_norm.weight']));
    expect(await isDraftModel('draft.gguf')).toBe(true);
  });

  it('allows a full model with a built-in prediction layer', async () => {
    mockFile(MTP, gguf(['output_norm.weight', 'blk.0.attn_norm.weight', 'blk.64.attn_norm.weight']));
    expect(await isDraftModel('full-mtp.gguf')).toBe(false);
  });

  it.each(['eagle3', 'dflash', 'gemma4-assistant'])('flags the draft-only architecture %s', async architecture => {
    mockFile({ 'general.architecture': architecture });
    expect(await isDraftModel('draft.gguf')).toBe(true);
  });

  it('allows models without prediction layers and never reads the file', async () => {
    mockFile({ 'general.architecture': 'llama' });
    expect(await isDraftModel('llama.gguf')).toBe(false);
    expect(RNFS.read).not.toHaveBeenCalled();
  });

  it('allows files it cannot read', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => { });
    mockFile(MTP, gguf(['blk.64.attn_norm.weight']).subarray(0, 5000));
    expect(await isDraftModel('truncated.gguf')).toBe(false);
    (loadLlamaModelInfo as jest.Mock).mockRejectedValue(new Error('bad file'));
    expect(await isDraftModel('broken.gguf')).toBe(false);
  });
});
