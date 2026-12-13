// Arcade Hub — deterministic initials avatar with a trusted, role-aware badge.
import { ShieldCheck } from 'lucide-react'
import { initialsOf } from '../utils/validation.js'

const ELEVATED_ROLES = new Set(['viewer', 'admin', 'operator'])
const KNOWN_ROLES = new Set(['member', ...ELEVATED_ROLES])

export default function Avatar({ name, color, size = 40, className = '', role, showMemberRole = false }) {
  const rawRole = String(role || '').toLowerCase()
  const normalizedRole = KNOWN_ROLES.has(rawRole) ? rawRole : 'member'
  const showRole = ELEVATED_ROLES.has(normalizedRole) || (showMemberRole && normalizedRole === 'member')
  const avatarStyle = {
    width: size,
    height: size,
    fontSize: Math.max(10, Math.floor(Number(size) * 0.38)),
    background: color || '#FFB400',
  }
  const avatar = (
    <span className={`avatar ${className}`.trim()} style={avatarStyle} aria-hidden="true">
      {initialsOf(name)}
    </span>
  )

  if (!showRole) return avatar

  const compact = Number(size) <= 48
  return (
    <span className={`avatar-role-wrap${compact ? ' avatar-role-wrap-compact' : ''}`} style={{ width: size, height: size }}>
      {avatar}
      <span
        className={`role-badge role-badge-${normalizedRole} avatar-role-badge${compact ? ' role-badge-compact' : ''}`}
        role="img"
        title={`Arcade Hub ${normalizedRole}`}
        aria-label={`Arcade Hub ${normalizedRole} role`}
      >
        <ShieldCheck size={compact ? 9 : 11} aria-hidden="true" />
        <span>{normalizedRole}</span>
      </span>
    </span>
  )
}
