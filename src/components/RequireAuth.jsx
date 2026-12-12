// Arcade Hub — route guard: requires sign-in and, optionally, a minimum role
import { useEffect } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { useAuth } from '../context/AuthContext.jsx'
import { Loader2, ShieldAlert } from 'lucide-react'

const ROLE_LEVEL = { member: 0, viewer: 1, admin: 2, operator: 3 }

export default function RequireAuth({ children, operator = false, minimumRole = 'member' }) {
  const { profile, loading } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()
  const required = operator ? 'operator' : (ROLE_LEVEL[minimumRole] === undefined ? 'member' : minimumRole)
  const role = ROLE_LEVEL[profile?.role] === undefined ? 'member' : profile.role

  useEffect(() => {
    if (!loading && !profile) {
      navigate('/login', { replace: true, state: { from: location.pathname + location.search } })
    }
  }, [loading, profile, navigate, location])

  if (loading) {
    return (
      <div className="page-loading"><Loader2 size={34} className="spin" /><p>Loading your profile…</p></div>
    )
  }
  if (!profile) return null
  if ((ROLE_LEVEL[role] ?? -1) < ROLE_LEVEL[required]) {
    const title = required === 'operator' ? 'Operators only' : `${required[0].toUpperCase()}${required.slice(1)} role required`
    return (
      <div className="page-loading">
        <ShieldAlert size={44} />
        <h2>{title}</h2>
        <p>This area is not available to your current account role.</p>
        <Link className="btn btn-ghost btn-sm" to="/">Back to the arcade</Link>
      </div>
    )
  }
  return children
}
