import Long from 'long';

export function toPlain(obj: any): any {
  if (Buffer.isBuffer(obj)) return obj.toString('base64');
  if (obj && typeof obj === 'object') {
    if (obj._bsontype === 'Long' || obj instanceof Long) return obj.toNumber();
    return Object.fromEntries(
      Object.entries(obj).map(([k, v]) => [k, this.toPlain(v)]),
    );
  }
  return obj;
}
