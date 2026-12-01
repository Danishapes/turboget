/**
 * TurboGet Batch URL Pattern Expander
 * Expands numeric and alphabetic ranges into lists of downloadable URLs.
 * Examples:
 *  - "https://example.com/img_[001-050].jpg" -> 50 URLs with 3-digit zero-padding
 *  - "https://example.com/vol_[a-f].pdf" -> vol_a.pdf ... vol_f.pdf
 *  - "https://example.com/ch[1-10]/page_[01-05].png" -> nested cartesian product
 */

export class BatchUrlExpander {
  private static readonly RANGE_REGEX = /\[([a-zA-Z0-9]+)-([a-zA-Z0-9]+)\]/;

  /**
   * Expands an input URL containing range patterns into an array of URLs.
   */
  public static expand(pattern: string, maxItems = 1000): string[] {
    let results = [pattern];

    while (results.some((url) => this.RANGE_REGEX.test(url))) {
      const nextResults: string[] = [];

      for (const currentUrl of results) {
        const match = currentUrl.match(this.RANGE_REGEX);
        if (!match) {
          nextResults.push(currentUrl);
          continue;
        }

        const fullBracket = match[0];
        const startStr = match[1];
        const endStr = match[2];

        const isNumeric = /^\d+$/.test(startStr) && /^\d+$/.test(endStr);
        const isAlpha = /^[a-zA-Z]$/.test(startStr) && /^[a-zA-Z]$/.test(endStr);

        if (isNumeric) {
          const startNum = parseInt(startStr, 10);
          const endNum = parseInt(endStr, 10);
          const padLength = startStr.length; // Preserves zero-padding if e.g. "001"

          const step = startNum <= endNum ? 1 : -1;
          for (let n = startNum; step > 0 ? n <= endNum : n >= endNum; n += step) {
            const numStr = String(n).padStart(padLength, '0');
            nextResults.push(currentUrl.replace(fullBracket, numStr));
            if (nextResults.length >= maxItems) break;
          }
        } else if (isAlpha) {
          const startCode = startStr.charCodeAt(0);
          const endCode = endStr.charCodeAt(0);
          const step = startCode <= endCode ? 1 : -1;

          for (let code = startCode; step > 0 ? code <= endCode : code >= endCode; code += step) {
            const charStr = String.fromCharCode(code);
            nextResults.push(currentUrl.replace(fullBracket, charStr));
            if (nextResults.length >= maxItems) break;
          }
        } else {
          // Unrecognized range format, keep unmodified
          nextResults.push(currentUrl);
        }

        if (nextResults.length >= maxItems) break;
      }

      results = nextResults;
    }

    return results.slice(0, maxItems);
  }

  /**
   * Detects whether a URL string contains expandable range brackets.
   */
  public static hasPattern(url: string): boolean {
    return this.RANGE_REGEX.test(url);
  }
}
