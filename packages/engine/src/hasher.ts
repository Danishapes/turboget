import * as fs from 'node:fs';
import * as crypto from 'node:crypto';

export type SupportedAlgorithm = 'md5' | 'sha1' | 'sha256';

/**
 * Computes hashes in a memory-efficient stream over the file on disk.
 */
export class FileHasher {
  /**
   * Computes the hex digest of the file for the specified algorithm.
   */
  static async compute(filePath: string, algorithm: SupportedAlgorithm): Promise<string> {
    return new Promise((resolve, reject) => {
      const hash = crypto.createHash(algorithm);
      const stream = fs.createReadStream(filePath);

      stream.on('data', (chunk) => hash.update(chunk));
      stream.on('end', () => resolve(hash.digest('hex')));
      stream.on('error', (err) => reject(err));
    });
  }

  /**
   * Verifies if the file matches an expected hash (case-insensitive).
   */
  static async verify(
    filePath: string,
    expectedHash: string,
    algorithm: SupportedAlgorithm
  ): Promise<boolean> {
    const actual = await this.compute(filePath, algorithm);
    return actual.toLowerCase() === expectedHash.trim().toLowerCase();
  }
}
