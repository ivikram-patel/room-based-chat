import { useEffect, useRef, useState } from 'react'
import { supabase } from './supabase.js'

const clean = (s) => s.trim().toLowerCase().replace(/[^a-z0-9-_]+/g, '-').slice(0, 40)
const getRoom = () => clean(decodeURIComponent(location.hash.slice(1)))

function useHashRoom() {

    const [room, setRoom] = useState(getRoom())

    useEffect(() => {
        const on = () => setRoom(getRoom())
        window.addEventListener('hashchange', on)
        return () => window.removeEventListener('hashchange', on)
    }, [])
    return room
}

function Join({ name, setName }) {

    const [room, setRoom] = useState('')

    const go = (e) => {
        e.preventDefault()
        const n = name.trim().slice(0, 24)
        const r = clean(room)
        if (!n || !r) return
        localStorage.setItem('chat-name', n)
        location.hash = r
    }

    return (
        <main className="join">
            <h1>Rooms</h1>
            <p>Anyone who knows a room's name can read and post in it. Pick a name that is hard to guess.</p>
            <form onSubmit={go}>
                <label>
                    Username
                    <input value={name} onChange={(e) => setName(e.target.value)} maxLength={24} autoFocus />
                </label>
                <label>
                    Password
                    <input value={room} onChange={(e) => setRoom(e.target.value)} maxLength={40} placeholder="e.g. kitchen-table-7f3a" />
                </label>
                <button type="submit" disabled={!name.trim() || !clean(room)}>Enter room</button>
            </form>
        </main>
    )
}

function Room({ room, name }) {
    const [messages, setMessages] = useState([])
    const [text, setText] = useState('')
    const [status, setStatus] = useState('connecting')
    const [error, setError] = useState('')
    const endRef = useRef(null)

    const add = (m) =>
        setMessages((prev) => (prev.some((x) => x.id === m.id) ? prev : [...prev, m]))

    useEffect(() => {
        let alive = true
        setMessages([])
        setError('')

        supabase
            .from('messages')
            .select('*')
            .eq('room', room)
            .order('created_at', { ascending: false })
            .limit(100)
            .then(({ data, error }) => {
                if (!alive) return
                if (error) return setError('Could not load history: ' + error.message)
                setMessages((prev) => {
                    const ids = new Set(prev.map((m) => m.id))
                    return [...data.reverse(), ...prev.filter((m) => !data.some((d) => d.id === m.id) || !ids.has(m.id))]
                })
            })

        const channel = supabase
            .channel('room:' + room)
            .on(
                'postgres_changes',
                { event: 'INSERT', schema: 'public', table: 'messages', filter: `room=eq.${room}` },
                (payload) => add(payload.new)
            )
            .subscribe((s) => alive && setStatus(s === 'SUBSCRIBED' ? 'live' : 'connecting'))

        return () => {
            alive = false
            supabase.removeChannel(channel)
        }
    }, [room])

    useEffect(() => {
        endRef.current?.scrollIntoView({ block: 'end' })
    }, [messages])

    const send = async (e) => {
        e.preventDefault()
        const body = text.trim()
        if (!body) return
        setText('')
        setError('')
        const { data, error } = await supabase
            .from('messages')
            .insert({ room, author: name, body })
            .select()
            .single()
        if (error) {
            setText(body)
            return setError('Message not sent: ' + error.message)
        }
        add(data)
    }

    return (
        <div className="room">
            <header>
                <div>
                    <strong>{room}</strong>
                    <span className={'dot ' + status} title={status} />
                    <span className="state">{status === 'live' ? 'Live' : 'Connecting'}</span>
                </div>
                <button className="ghost" onClick={() => (location.hash = '')}>Leave room</button>
            </header>

            <ol className="feed" aria-live="polite">
                {messages.length === 0 && <li className="empty">No messages yet. Say something.</li>}
                {messages.map((m) => (
                    <li key={m.id} className={m.author === name ? 'mine' : 'theirs'}>
                        <span className="meta">
                            {m.author} · {new Date(m.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                        </span>
                        <p>{m.body}</p>
                    </li>
                ))}
                <div ref={endRef} />
            </ol>

            {error && <div className="error" role="alert">{error}</div>}

            <form className="composer" onSubmit={send}>
                <input value={text} onChange={(e) => setText(e.target.value)} maxLength={2000} placeholder="Write a message" aria-label="Message" />
                <button type="submit" disabled={!text.trim()}>Send</button>
            </form>
        </div>
    )
}

export default function App() {
    const room = useHashRoom()
    const [name, setName] = useState(localStorage.getItem('chat-name') || '')
    if (!room || !name.trim()) return <Join name={name} setName={setName} />
    return <Room room={room} name={name.trim()} />
}
