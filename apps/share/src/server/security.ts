// Secrets of the service: the token of a link, the key of an organization,
// the PIN of a link and the cookie that remembers a PIN was typed. Tokens and
// keys are long random strings, so a plain hash keeps them safe at rest; a
// PIN is short, so it is stretched and its attempts are limited.

import { createHash, createHmac, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto'

export const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex')

/** Token of a link: 128 random bits, 22 URL-safe characters. */
export const newToken = (): string => randomBytes(16).toString('base64url')

/** Key of an organization, shown once when it is created. */
export const newOrganizationKey = (): string => `yx_${randomBytes(24).toString('base64url')}`

export function hashPin(pin: string): string {
  const salt = randomBytes(16).toString('hex')
  return `${salt}:${scryptSync(pin, salt, 32).toString('hex')}`
}

export function pinMatches(pin: string, stored: string): boolean {
  const [salt, hash] = stored.split(':')
  if (!salt || !hash) return false
  const expected = Buffer.from(hash, 'hex')
  const given = scryptSync(pin, salt, 32)
  return expected.length === given.length && timingSafeEqual(expected, given)
}

const sign = (secret: string, shareId: string, pinHash: string, expiresAtMs: number): string => createHmac('sha256', secret).update(`${shareId}.${pinHash}.${expiresAtMs}`).digest('base64url')

/** Value of the cookie that lets a browser back in without typing the PIN again. It dies with the PIN it was issued for. */
export function signAccess(secret: string, shareId: string, pinHash: string, expiresAtMs: number): string {
  return `${expiresAtMs}.${sign(secret, shareId, pinHash, expiresAtMs)}`
}

export function accessIsValid(secret: string, shareId: string, pinHash: string, value: string | undefined, nowMs: number): boolean {
  if (!value) return false
  const [expires, signature] = value.split('.')
  const expiresAtMs = Number(expires)
  if (!signature || !Number.isFinite(expiresAtMs) || expiresAtMs <= nowMs) return false
  const expected = Buffer.from(sign(secret, shareId, pinHash, expiresAtMs))
  const given = Buffer.from(signature)
  return expected.length === given.length && timingSafeEqual(expected, given)
}

/** Name of the access cookie of a link. */
export const accessCookie = (shareId: string): string => `yuxi_share_${shareId.replace(/[^a-zA-Z0-9]/g, '')}`
