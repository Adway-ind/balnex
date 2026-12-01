const MAX_ADDRESS_LENGTH = 500;

/**
 * Tidy an address, keeping its lines. A missing or blank address becomes null.
 * Return undefined if it isn't text or is too long.
 */
function readAddress(value) {
  if (value === null || value === undefined) return null;
  if (typeof value !== "string") return undefined;

  const address = value
    .split(/\r\n|\r|\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .join("\n");

  if (address.length > MAX_ADDRESS_LENGTH) return undefined;

  return address || null;
}

module.exports = { MAX_ADDRESS_LENGTH, readAddress };
