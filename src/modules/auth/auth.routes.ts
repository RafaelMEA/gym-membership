import { Router } from 'express'
import { register, login, me, logout } from './auth.controller.js'
import { requireAuth } from '../../middleware/requireAuth.js'

export const authRouter = Router()

// Staff accounts are minted by an existing admin only. Without this,
// anyone who can reach the server could POST /api/auth/register and
// create a login for themselves.
authRouter.post('/register', requireAuth, register)
authRouter.post('/login', login)
authRouter.get('/me', requireAuth, me)
authRouter.post('/logout', logout)