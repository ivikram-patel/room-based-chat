import { useEffect, useState } from 'react'
import { supabase } from './supabase.js'
import Room from './Room.jsx'

function useSession() {
    const [session, setSession] = useState(undefined)
    useEffect(() => {
        supabase.auth.getSession().then(({ data }) => setSession(data.session))
        const { data } = supabase.auth.onAuthStateChange((_e, s) => setSession(s))
        return () => data.subscription.unsubscribe()
    }, [])
    return session
}

function useHash() {
    const [h, setH] = useState(() => {
        if (location.hash) history.replaceState(history.state, '', location.pathname + location.search)
        return ''
    })
    useEffect(() => {
        const f = () => setH(location.hash.slice(1))
        const restore = (e) => {
            if (e.persisted) {
                history.replaceState(history.state, '', location.pathname + location.search)
                setH('')
            }
        }
        addEventListener('hashchange', f)
        addEventListener('pageshow', restore)
        return () => {
            removeEventListener('hashchange', f)
            removeEventListener('pageshow', restore)
        }
    }, [])
    return h
}

const clean = (s) => s.trim().toLowerCase().replace(/[^a-z0-9-_]+/g, '-').slice(0, 40)

function Join({ session }) {
    const [name, setName] = useState('')
    const [room, setRoom] = useState('')
    const [err, setErr] = useState('')
    const [busy, setBusy] = useState(false)

    const enter = async (e) => {
        e.preventDefault()
        setBusy(true)
        setErr('')
        const r = clean(room)
        if (!session) {
            const { error } = await supabase.auth.signInAnonymously({ options: { data: { name: name.trim() } } })
            if (error) {
                setBusy(false)
                return setErr(error.message + ' (In Supabase, turn on Allow anonymous sign-ins.)')
            }
        } else {
            const { error } = await supabase.auth.updateUser({ data: { name: name.trim() } })
            if (error) {
                setBusy(false)
                return setErr(error.message)
            }
        }
        const { data, error } = await supabase.rpc('enter_room', { room_name: r })
        setBusy(false)
        if (error) return setErr(error.message)
        location.hash = data
    }

    const reset = () => {
        if (confirm('You will lose your seat in your rooms on this device. Continue?')) supabase.auth.signOut()
    }

    return (
        <main className="join">
            <h1>Rooms</h1>
            <p>Enter a room name. A room holds 2 people, and once two have joined nobody else can get in. Use a name that is hard to guess.</p>
            <form onSubmit={enter} autoComplete="off">
                <label>User Name<input value={name} onChange={(e) => setName(e.target.value)} maxLength={24} autoComplete="off" required autoFocus /></label>
                <label>Password<input value={room} onChange={(e) => setRoom(e.target.value)} maxLength={40} autoComplete="off" placeholder="e.g. blue-kettle-7f3a" required /></label>
                {err && <div className="error" role="alert">{err}</div>}
                <button type="submit" disabled={busy || !clean(room) || !name.trim()}>Enter room</button>
            </form>
            {session && <button className="ghost" onClick={reset}>Reset identity</button>}
        </main>
    )
}

export default function App() {
    const session = useSession()
    const hash = useHash()
    if (session === undefined) return <div className="center">Loading…</div>
    if (session && hash) return <Room key={hash} roomId={hash} me={session.user.id} myName={session.user.user_metadata?.name || 'Someone'} token={session.access_token} />
    return <Join session={session} />
}
