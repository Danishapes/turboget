export class NativeMessagingProtocol {
  private buffer = Buffer.alloc(0);

  /**
   * Appends incoming data from stdin and extracts all complete JSON messages.
   */
  feed(chunk: Buffer): unknown[] {
    this.buffer = Buffer.concat([this.buffer, chunk]);
    const messages: unknown[] = [];

    while (this.buffer.length >= 4) {
      // 4 bytes unsigned 32-bit integer, little-endian
      const messageLength = this.buffer.readUInt32LE(0);

      // If full message hasn't arrived yet, wait for more chunks
      if (this.buffer.length < 4 + messageLength) {
        break;
      }

      // Slice out the message payload
      const jsonBuffer = this.buffer.subarray(4, 4 + messageLength);
      this.buffer = this.buffer.subarray(4 + messageLength);

      try {
        const jsonStr = jsonBuffer.toString('utf-8');
        const parsed = JSON.parse(jsonStr);
        messages.push(parsed);
      } catch (err) {
        console.error('Failed to parse Native Messaging JSON payload:', err);
      }
    }

    return messages;
  }

  /**
   * Formats a JSON object into a 4-byte length-prefixed little-endian binary frame.
   */
  static formatMessage(data: unknown): Buffer {
    const jsonStr = JSON.stringify(data);
    const jsonBytes = Buffer.from(jsonStr, 'utf-8');
    const header = Buffer.alloc(4);
    header.writeUInt32LE(jsonBytes.length, 0);
    return Buffer.concat([header, jsonBytes]);
  }
}
