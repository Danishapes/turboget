import { test, describe } from 'node:test';
import * as assert from 'node:assert';
import * as path from 'node:path';
import { detectFormat, formatDownloadList, parseDownloadList, parseEf2, parseTextList } from '../src/main/list-formats.ts';
import { matchLogin, normalizeDomain } from '../src/main/site-match.ts';
import { folderForFile } from '../src/main/category-folders.ts';
import { categoryOf, setCustomCategories } from '@turboget/shared';

describe('Listas de descargas', () => {
  test('texto: saca cada dirección una vez y sin la puntuación de la frase', () => {
    const text = 'Bájalo de https://a.com/x.zip, o de (ftp://b.org/y.iso).\nOtra vez: https://a.com/x.zip\nnada aquí';
    assert.deepStrictEqual(parseTextList(text).map((e) => e.url), ['https://a.com/x.zip', 'ftp://b.org/y.iso']);
  });

  test('EF2: bloques con referer, user-agent y cookie', () => {
    const ef2 = '<\r\nhttps://a.com/1.zip\r\nreferer: https://a.com/\r\nUser-Agent: UA/1\r\ncookie: s=1\r\n>\r\n<\r\nhttps://a.com/2.zip\r\n>\r\n';
    assert.strictEqual(detectFormat(ef2), 'ef2');
    const list = parseEf2(ef2);
    assert.strictEqual(list.length, 2);
    assert.deepStrictEqual(list[0], { url: 'https://a.com/1.zip', referer: 'https://a.com/', userAgent: 'UA/1', cookies: 's=1' });
    assert.deepStrictEqual(list[1], { url: 'https://a.com/2.zip' });
  });

  test('JSON de TurboGet: exportar e importar conserva nombre, carpeta, hash y espejos', () => {
    const items = [
      {
        url: 'https://a.com/big.iso',
        filename: 'big.iso',
        savePath: 'D:\\Descargas',
        description: 'imagen',
        mirrors: ['https://m.a.com/big.iso'],
        hashExpected: 'ab'.repeat(32),
        hashAlgorithm: 'sha256' as const,
        status: 'completed',
        totalBytes: 1234,
      },
      { url: 'https://b.com/f.pdf' },
    ];
    const json = formatDownloadList(items, 'json', '1.3.0');
    assert.strictEqual(JSON.parse(json).app, 'TurboGet');
    const back = parseDownloadList(json, 'lista.json');
    assert.strictEqual(back.length, 2);
    assert.deepStrictEqual(back[0], {
      url: 'https://a.com/big.iso',
      filename: 'big.iso',
      savePath: 'D:\\Descargas',
      description: 'imagen',
      mirrors: ['https://m.a.com/big.iso'],
      hashExpected: 'ab'.repeat(32),
      hashAlgorithm: 'sha256',
    });
    assert.strictEqual(back[1].url, 'https://b.com/f.pdf');
  });

  test('exportar a .txt y .ef2 se vuelve a leer igual', () => {
    const items = [{ url: 'https://a.com/1.zip' }, { url: 'https://a.com/2.zip' }];
    for (const format of ['txt', 'ef2'] as const) {
      const out = formatDownloadList(items, format);
      assert.deepStrictEqual(parseDownloadList(out, 'x.' + format).map((e) => e.url), items.map((i) => i.url), format);
    }
  });

  test('un JSON que no es de TurboGet da error claro', () => {
    assert.throws(() => parseDownloadList('{"foo": 1}', 'otra.json'), /TurboGet/);
  });
});

describe('Inicios de sesión por sitio', () => {
  test('normaliza lo que escribe el usuario', () => {
    assert.strictEqual(normalizeDomain(' https://www.Example.com/descargas '), 'example.com');
    assert.strictEqual(normalizeDomain('ftp.example.com:21'), 'ftp.example.com');
    assert.strictEqual(normalizeDomain('example.com.'), 'example.com');
  });

  test('vale para el sitio y sus subdominios, gana el más concreto, nunca otro sitio', () => {
    const list = [
      { domain: 'example.com', username: 'general' },
      { domain: 'files.example.com', username: 'archivos' },
    ];
    assert.strictEqual(matchLogin(list, 'https://example.com/a.zip')?.username, 'general');
    assert.strictEqual(matchLogin(list, 'https://cdn.example.com/a.zip')?.username, 'general');
    assert.strictEqual(matchLogin(list, 'https://files.example.com/a.zip')?.username, 'archivos');
    assert.strictEqual(matchLogin(list, 'https://badexample.com/a.zip'), undefined);
    assert.strictEqual(matchLogin(list, 'https://example.com.evil.net/a.zip'), undefined);
    assert.strictEqual(matchLogin(list, 'no es una url'), undefined);
  });
});

describe('Categorías propias', () => {
  const base = path.join(path.sep, 'Descargas');

  test('van antes que las de serie y cada una a su carpeta', () => {
    setCustomCategories([
      { id: 'c1', name: 'Libros', extensions: ['.PDF', 'epub'] },
      { id: 'c2', name: 'Juegos', extensions: ['iso'], folder: path.join(path.sep, 'Juegos') },
      { id: 'c3', name: 'Fotos', extensions: ['jpg'], folder: 'Imágenes' },
    ]);
    try {
      assert.strictEqual(categoryOf('manual.pdf').name, 'Libros');
      assert.strictEqual(categoryOf('notas.docx').id, 'documents');
      assert.strictEqual(folderForFile(base, true, 'manual.pdf'), path.join(base, 'Libros'));
      assert.strictEqual(folderForFile(base, true, 'juego.iso'), path.join(path.sep, 'Juegos'));
      assert.strictEqual(folderForFile(base, true, 'foto.jpg'), path.join(base, 'Imágenes'));
      assert.strictEqual(folderForFile(base, true, 'setup.exe'), path.join(base, 'Programs'));
      // Sin subcarpetas por tipo: las de serie van a la principal; una carpeta elegida a mano se respeta.
      assert.strictEqual(folderForFile(base, false, 'setup.exe'), base);
      assert.strictEqual(folderForFile(base, false, 'manual.pdf'), base);
      assert.strictEqual(folderForFile(base, false, 'foto.jpg'), path.join(base, 'Imágenes'));
    } finally {
      setCustomCategories([]);
    }
    assert.strictEqual(categoryOf('manual.pdf').id, 'documents');
  });
});
