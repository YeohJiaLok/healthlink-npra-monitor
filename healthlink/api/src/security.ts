import { createHash, randomBytes, scrypt, timingSafeEqual, type ScryptOptions } from 'node:crypto';

const PARAMS = { N: 2 ** 17, r: 8, p: 1, maxmem: 256 * 1024 * 1024 }; // OWASP scrypt baseline

const derive = (password: string, salt: Buffer, options: ScryptOptions) =>
  new Promise<Buffer>((ok, fail) =>
    scrypt(password, salt, 32, options, (err, key) => (err ? fail(err) : ok(key))));

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  return `${salt.toString('base64')}.${(await derive(password, salt, PARAMS)).toString('base64')}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [salt = '', key = ''] = stored.split('.');
  const expected = Buffer.from(key, 'base64');
  const actual = await derive(password, Buffer.from(salt, 'base64'), PARAMS);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

/** Compared against when the account does not exist, so both paths take equally long. */
export const DUMMY_HASH = await hashPassword(randomBytes(16).toString('hex'));

export const newToken = () => randomBytes(32).toString('base64url');
/** Only the hash is stored, so a leaked database does not contain usable sessions. */
export const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');
