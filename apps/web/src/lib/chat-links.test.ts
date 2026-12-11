import { afterEach, describe, expect, it, vi } from 'vitest';
import { chatTransferFiles, validateChatFile } from './chat-files';
import { chatPagePreview, findChatLinks, loadChatLinks } from './chat-links';

afterEach(() => vi.unstubAllGlobals());

describe('AI Chat input', () => {
  it('recognizes pasted domains with a path and www links without turning email addresses into sources', () => {
    expect(findChatLinks('ru.wikipedia.org/wiki/IPhone_(первого_поколения) www.example.org user@example.org/path').urls)
      .toEqual([new URL('https://ru.wikipedia.org/wiki/IPhone_(первого_поколения)').href, 'https://www.example.org/']);
  });

  it('keeps the Cyrillic Wikipedia path, balanced parentheses and query from a quoted link', () => {
    const url = 'https://ru.wikipedia.org/wiki/IPhone_(первого_поколения)?ysclid=example';
    expect(findChatLinks('«' + url + '». О чём статья?')).toEqual({ urls: [new URL(url).href], limited: false });
  });

  it('finds distinct public URL candidates in pasted text and strips Markdown delimiters', () => {
    expect(findChatLinks('[One](https://one.example/wiki/Test_(a)). https://one.example/wiki/Test_(a)#a; '
      + 'https://two.example/ … https://[2606:4700::1111] https://four.example/')).toEqual({
      urls: ['https://one.example/wiki/Test_(a)', 'https://two.example/', 'https://[2606:4700::1111]/'], limited: true,
    });
  });

  it('preserves dropped filenames and assigns an extension to a nameless clipboard image', () => {
    const picture = new File(['image'], '', { type: 'image/png' });
    const clipboard = { files: [], items: [{ kind: 'file', getAsFile: () => picture }] } as unknown as DataTransfer;
    const [file] = chatTransferFiles(clipboard);
    expect(file?.name).toBe('attachment.png');
    expect(() => validateChatFile(file!)).not.toThrow();
    const dropped = new File(['test'], 'notes.txt');
    expect(chatTransferFiles({ files: [dropped], items: [] } as unknown as DataTransfer)[0]).toBe(dropped);
    expect(chatTransferFiles({ files: [], items: [{ kind: 'string' }] } as unknown as DataTransfer)).toEqual([]);
  });

  it('adds retrieved sources as untrusted text and reports pages that could not be opened', async () => {
    const url = 'https://one.example/';
    const unavailable = 'https://two.example/';
    const fetch = vi.fn().mockResolvedValue(Response.json({ results: [
      { url, finalUrl: url, status: 'metadata', title: 'Example', text: '', truncated: false },
      { url: unavailable, status: 'unavailable' },
    ] }));
    vi.stubGlobal('fetch', fetch);
    const { files, issues } = await loadChatLinks([url, unavailable], new AbortController().signal);
    expect(fetch).toHaveBeenCalledWith('/api/chat/links', expect.objectContaining({ method: 'POST' }));
    expect(files).toMatchObject([{ name: url, webSource: true, mimeType: 'text/plain', data: expect.stringContaining('Only page metadata') }]);
    expect(chatPagePreview(files[0]!)).toBe('Example');
    expect(issues).toEqual([{ url, status: 'metadata' }, { url: unavailable, status: 'unavailable' }]);
  });
});
