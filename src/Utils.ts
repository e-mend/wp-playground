import Long from 'long';

export function toPlain(obj: any): any {
  if (Buffer.isBuffer(obj)) return obj.toString('base64');
  if (obj && typeof obj === 'object') {
    if (obj._bsontype === 'Long' || obj instanceof Long) return obj.toNumber();
    const result = Object.fromEntries(
      Object.entries(obj)
        .map(([k, v]) => [k, toPlain(v)])
        .filter(([k, v]) => {
          if (v === null || v === undefined) return false;
          if (Array.isArray(v) && v.length === 0) return false;
          if (typeof v === 'object' && Object.keys(v).length === 0)
            return false;
          return true;
        }),
    );
    return result;
  }
  return obj;
}
