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
    const [h, setH] = useState(location.hash.slice(1))
    useEffect(() => {
        const f = () => setH(location.hash.slice(1))
        addEventListener('hashchange', f)
        return () => removeEventListener('hashchange', f)
    }, [])
    return h
}

const clean = (s) => s.trim().toLowerCase().replace(/[^a-z0-9-_]+/g, '-').slice(0, 40)

function Join({ session }) {
    const known = session?.user.user_metadata?.name
    const [name, setName] = useState(localStorage.getItem('chat-name') || '')
    const [room, setRoom] = useState(localStorage.getItem('chat-room') || '')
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
            localStorage.setItem('chat-name', name.trim())
        }
        const { data, error } = await supabase.rpc('enter_room', { room_name: r })
        setBusy(false)
        if (error) return setErr(error.message)
        localStorage.setItem('chat-room', r)
        location.hash = data
    }

    const reset = () => {
        if (confirm('You will lose your seat in your rooms on this device. Continue?')) supabase.auth.signOut()
    }

    return (
        <main className="join">
            <h1>Rooms</h1>
            <p>Enter a room name. A room holds 2 people, and once two have joined nobody else can get in. Use a name that is hard to guess.</p>
            <form onSubmit={enter}>
                <label>User Name<input value={name} onChange={(e) => setName(e.target.value)} maxLength={24} required autoFocus /></label>

                {/* {session ? (
                    <p>You are {known || 'signed in'}.</p>
                ) : (
                    <label>User Name<input value={name} onChange={(e) => setName(e.target.value)} maxLength={24} required autoFocus /></label>
                )} */}
                <label>Password<input value={room} onChange={(e) => setRoom(e.target.value)} maxLength={40} placeholder="e.g. blue-kettle-7f3a" required /></label>
                {err && <div className="error" role="alert">{err}</div>}
                <button type="submit" disabled={busy || !clean(room) || (!session && !name.trim())}>Enter room</button>
            </form>
            {session && <button className="ghost" onClick={reset}>Reset identity</button>}
        </main>
    )
}

export default function App() {
    const session = useSession()
    const hash = useHash()
    if (session === undefined) return <div className="center">Loading…</div>
    if (session && hash) return <Room roomId={hash} me={session.user.id} myName={session.user.user_metadata?.name || 'Someone'} />
    return <Join session={session} />
}
