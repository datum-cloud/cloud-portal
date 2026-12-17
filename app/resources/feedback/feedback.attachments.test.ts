import {
  ATTACHMENT_MAX_BYTES,
  attachmentContentType,
  attachmentProblem,
  uploadAttachments,
} from './feedback.attachments';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const file = (name: string, content: BlobPart = 'text', type = '') =>
  new File([content], name, { type });
const binary = new Uint8Array([0x50, 0x4b, 3, 4, 0, 0]);

describe('attachmentContentType', () => {
  it('sends what the service takes, and text browsers do not recognise as text', async () => {
    expect(await attachmentContentType(file('a.png', binary, 'image/png'))).toBe('image/png');
    expect(await attachmentContentType(file('a.pdf', binary, 'application/pdf'))).toBe(
      'application/pdf'
    );
    expect(await attachmentContentType(file('deploy.log'))).toBe('text/plain');
    expect(await attachmentContentType(file('a.yaml', 'a: 1', 'application/x-yaml'))).toBe(
      'text/plain'
    );
    expect(await attachmentContentType(file('a.JSON', '{}'))).toBe('application/json');
    expect(await attachmentContentType(file('a.zip', binary, 'application/zip'))).toBeUndefined();
  });
});

describe('attachmentProblem', () => {
  it('names the file and says what is wrong with it', async () => {
    expect(await attachmentProblem(file('ok.log'))).toBeUndefined();
    expect(await attachmentProblem(file('empty.log', ''))).toBe('empty.log is empty.');
    expect(await attachmentProblem(file('a.zip', binary))).toContain("a.zip can't be attached");
    const atLimit = file('big.log', new Uint8Array(ATTACHMENT_MAX_BYTES).fill(65));
    expect(await attachmentProblem(atLimit)).toBeUndefined();
    const over = file('big.log', new Uint8Array(ATTACHMENT_MAX_BYTES + 1).fill(65));
    expect(await attachmentProblem(over)).toBe('big.log is over 10 MB.');
  });
});

describe('uploadAttachments', () => {
  const fetchMock = vi.fn<typeof fetch>();
  let next = 0;
  beforeEach(() => {
    next = 0;
    fetchMock.mockReset();
    fetchMock.mockImplementation((url) => {
      const name = new URL(String(url), 'http://x').searchParams.get('name');
      return Promise.resolve(
        Response.json({ uploadRef: `up-${++next}`, name, contentType: 'text/plain' })
      );
    });
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('stores each file in order and returns the references', async () => {
    const refs = await uploadAttachments('submissions', [file('a & b.log'), file('b.json', '{}')]);
    expect(refs.map((ref) => [ref.uploadRef, ref.name])).toEqual([
      ['up-1', 'a & b.log'],
      ['up-2', 'b.json'],
    ]);
    expect(fetchMock.mock.calls[0][0]).toBe(
      '/api/feedback/uploads/submissions?name=a%20%26%20b.log'
    );
    expect(new Headers(fetchMock.mock.calls[1][1]?.headers).get('Content-Type')).toBe(
      'application/json'
    );
  });

  it('does not store a file twice when sending is tried again, except for a report', async () => {
    const log = file('a.log');
    await uploadAttachments('submissions', [log]);
    expect(await uploadAttachments('submissions', [log])).toMatchObject([{ uploadRef: 'up-1' }]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await uploadAttachments('securityreports', [log]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('says which file failed and why, and tries it again next time', async () => {
    const log = file('a.log');
    fetchMock.mockResolvedValueOnce(
      Response.json(
        { code: 'FILE_REFUSED', message: 'the file looks like malware' },
        { status: 422 }
      )
    );
    await expect(uploadAttachments('submissions', [log])).rejects.toMatchObject({
      message: "Couldn't attach a.log: the file looks like malware",
      status: 422,
    });
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await expect(uploadAttachments('submissions', [log])).rejects.toThrow(/a\.log.*connection/);
    expect(await uploadAttachments('submissions', [log])).toHaveLength(1);
  });

  it('never sends a file the service would not take', async () => {
    await expect(uploadAttachments('submissions', [file('a.zip', binary)])).rejects.toThrow(
      'a.zip'
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
