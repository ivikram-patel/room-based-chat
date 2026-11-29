import { useEffect, useRef, useState } from 'react'
import { supabase } from './supabase.js'

const BUCKET = 'chat-files'
const MAX_MB = 5
const KEEP_DAYS = 3 // keep in sync with the cron interval in supabase-v2.sql
const canNotify = typeof Notification !== 'undefined'

// Android Chrome forbids new Notification(); it must go through a service worker.
async function notify(title, body) {
	try {
		const reg = await navigator.serviceWorker?.getRegistration()
		if (reg) return reg.showNotification(title, { body, tag: 'chat' })
		new Notification(title, { body })
	} catch { }
}

const merge = (a, b) => {
	const m = new Map()
		;[...a, ...b].forEach((x) => m.set(x.id, x))
	return [...m.values()].sort((x, y) => x.id - y.id)
}

// Storage rows can't be safely deleted with SQL, so expired files are removed through the Storage API.
async function sweep(roomId) {
	const { data } = await supabase.storage.from(BUCKET).list(roomId, { limit: 200 })
	const cutoff = Date.now() - KEEP_DAYS * 864e5
	const old = (data || [])
		.filter((f) => f.created_at && new Date(f.created_at).getTime() < cutoff)
		.map((f) => `${roomId}/${f.name}`)
	if (old.length) await supabase.storage.from(BUCKET).remove(old)
}

function Attachment({ m }) {
	const [url, setUrl] = useState(null)
	useEffect(() => {
		supabase.storage.from(BUCKET).createSignedUrl(m.file_path, 3600).then(({ data }) => setUrl(data?.signedUrl || ''))
	}, [m.file_path])
	if (url === null) return <span className="file">Loading file…</span>
	if (url === '') return <span className="file">File expired</span>
	return m.file_type?.startsWith('image/') ? (
		<a href={url} target="_blank" rel="noreferrer"><img className="pic" src={url} alt={m.file_name} /></a>
	) : (
		<a className="file" href={url} target="_blank" rel="noreferrer">{m.file_name}</a>
	)
}

export default function Room({ roomId, me, myName, token }) {
	const [room, setRoom] = useState(null)
	const [msgs, setMsgs] = useState([])
	const [names, setNames] = useState({})
	const [text, setText] = useState('')
	const [reply, setReply] = useState(null)
	const [err, setErr] = useState('')
	const [live, setLive] = useState(false)
	const [perm, setPerm] = useState(canNotify ? Notification.permission : 'unsupported')
	const [others, setOthers] = useState([])
	const [ending, setEnding] = useState(false)
	const namesRef = useRef({})
	const endRef = useRef(null)
	const fileRef = useRef(null)
	const chRef = useRef(null)
	const tokenRef = useRef(token)
	const endingRef = useRef(false)
	const clearedRef = useRef(false)
	const closeSentRef = useRef(false)
	tokenRef.current = token

	const endChat = async () => {
		if (endingRef.current) return
		endingRef.current = true
		setEnding(true)
		setErr('')
		const { error } = await supabase.rpc('clear_room', { rid: roomId })
		if (error) {
			endingRef.current = false
			setEnding(false)
			setErr('Could not end chat: ' + error.message)
			return
		}
		clearedRef.current = true
		try {
			const status = await chRef.current?.send({ type: 'broadcast', event: 'ended', payload: {} })
			if (status && status !== 'ok') console.error('Could not notify the other participant that the chat ended:', status)
		} catch (error) {
			console.error('Could not notify the other participant that the chat ended:', error)
		}
		location.hash = ''
	}

	const add = (m) => setMsgs((p) => merge(p, [m]))
	const loadNames = async () => {
		const { data } = await supabase.from('profiles').select('id,name')
		const map = Object.fromEntries((data || []).map((p) => [p.id, p.name]))
		namesRef.current = map
		setNames(map)
		return map
	}

	useEffect(() => {
		let alive = true
		let hadOther = false
		setRoom(null); setMsgs([]); setReply(null); setErr(''); setOthers([])
		supabase.from('rooms').select('id,name,invite_code').eq('id', roomId).maybeSingle()
			.then(({ data }) => alive && setRoom(data || false))
		loadNames()
		supabase.from('messages').select('*').eq('room_id', roomId)
			.order('created_at', { ascending: false }).limit(100)
			.then(({ data, error }) => {
				if (!alive) return
				if (error) return setErr('Could not load messages: ' + error.message)
				setMsgs((p) => merge(p, data))
			})
		sweep(roomId)

		const ch = supabase.channel('room:' + roomId, { config: { presence: { key: me } } })
			.on('presence', { event: 'sync' }, () => {
				const st = ch.presenceState()
				const online = Object.entries(st).filter(([k]) => k !== me).map(([, v]) => v[0]?.name || 'Someone')
				setOthers(online)
				if (hadOther && !online.length) endChat()
				hadOther = online.length > 0
			})
			.on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'messages', filter: `room_id=eq.${roomId}` },
				async ({ new: m }) => {
					let nm = namesRef.current
					if (!nm[m.user_id]) nm = await loadNames()
					add(m)
					if (m.user_id !== me && document.hidden && canNotify && Notification.permission === 'granted')
						notify(nm[m.user_id] || 'New message', m.body || m.file_name || 'Sent a file')
				})
			.on('broadcast', { event: 'cleared' }, () => { setMsgs([]); setReply(null) })
			.on('broadcast', { event: 'ended' }, () => {
				endingRef.current = true
				clearedRef.current = true
				location.hash = ''
			})
			.subscribe((s) => {
				if (!alive) return
				setLive(s === 'SUBSCRIBED')
				if (s === 'SUBSCRIBED') ch.track({ name: myName })
			})
		chRef.current = ch
		return () => { alive = false; chRef.current = null; supabase.removeChannel(ch) }
	}, [roomId])

	// Browsers may interrupt pagehide requests; presence provides a fallback while the other participant is connected.
	useEffect(() => {
		const beat = () => {
			supabase.rpc('touch_room', { rid: roomId }).then(() => { })
		}
		const request = (rpc) => {
			if (!tokenRef.current) {
				console.error(`Could not ${rpc}: missing session token`)
				return
			}
			return fetch(`${import.meta.env.VITE_SUPABASE_URL}/rest/v1/rpc/${rpc}`, {
				method: 'POST',
				keepalive: true,
				headers: { apikey: import.meta.env.VITE_SUPABASE_ANON_KEY, Authorization: 'Bearer ' + tokenRef.current, 'Content-Type': 'application/json' },
				body: JSON.stringify({ rid: roomId }),
			}).then((response) => {
				if (!response.ok) console.error(`Could not ${rpc}:`, response.status)
			}).catch((error) => console.error(`Could not ${rpc}:`, error))
		}
		const close = () => {
			if (closeSentRef.current) return
			closeSentRef.current = true
			if (!clearedRef.current) {
				const clearing = request('clear_room')
				if (clearing) clearing.then(() => request('release_room'))
			} else {
				request('release_room')
			}
		}
		const vis = () => { if (!document.hidden) beat() }
		beat()
		const t = setInterval(beat, 30000)
		document.addEventListener('visibilitychange', vis)
		addEventListener('pageshow', beat)
		addEventListener('pagehide', close)
		return () => {
			clearInterval(t)
			document.removeEventListener('visibilitychange', vis)
			removeEventListener('pageshow', beat)
			removeEventListener('pagehide', close)
			close()
		}
	}, [roomId])

	useEffect(() => { endRef.current?.scrollIntoView({ block: 'end' }) }, [msgs])

	const insert = async (fields) => {
		setErr('')
		const { data, error } = await supabase.from('messages')
			.insert({ room_id: roomId, reply_to: reply?.id ?? null, ...fields }).select().single()
		if (error) { setErr('Not sent: ' + error.message); return false }
		add(data); setReply(null)
		return true
	}
	const send = async (e) => {
		e.preventDefault()
		const body = text.trim()
		if (!body) return
		setText('')
		if (!(await insert({ body }))) setText(body)
	}
	const attach = async (e) => {
		const f = e.target.files[0]
		e.target.value = ''
		if (!f) return
		if (f.size > MAX_MB * 1048576) return setErr(`File is over ${MAX_MB} MB.`)
		const path = `${roomId}/${crypto.randomUUID()}-${f.name.replace(/[^\w.-]+/g, '_')}`
		const { error } = await supabase.storage.from(BUCKET).upload(path, f, { contentType: f.type || undefined })
		if (error) return setErr('Upload failed: ' + error.message)
		await insert({ file_path: path, file_name: f.name, file_type: f.type })
	}

	const clearChat = async () => {
		if (!confirm('Delete every message and file in this room for both people? This cannot be undone.')) return
		setErr('')
		const { error } = await supabase.rpc('clear_room', { rid: roomId })
		if (error) return setErr('Could not clear chat: ' + error.message)
		const { data } = await supabase.storage.from(BUCKET).list(roomId, { limit: 1000 })
		if (data?.length) {
			const { error: fe } = await supabase.storage.from(BUCKET).remove(data.map((f) => `${roomId}/${f.name}`))
			if (fe) setErr('Messages cleared, but some files could not be deleted: ' + fe.message)
		}
		setMsgs([]); setReply(null)
		chRef.current?.send({ type: 'broadcast', event: 'cleared', payload: {} })
	}

	if (room === null) return <div className="center">Loading…</div>
	if (room === false) return <div className="center">You are not a member of this room. <a href="#">Back to your rooms</a></div>

	const byId = Object.fromEntries(msgs.map((m) => [m.id, m]))
	const who = (id) => (id === me ? 'You' : names[id] || 'Someone')
	const snippet = (m) => `${who(m.user_id)}: ${(m.body || m.file_name || '').slice(0, 80)}`

	return (
		<div className="room">
			<header>
				<div className="title">
					<strong>{room.name}</strong>
					<span className={'dot ' + (live && others.length ? 'live' : '')} />
					<span className="state">{!live ? 'Connecting' : others.length ? others.join(', ') + ' is online' : 'Only you here'}</span>
				</div>
				<div className="actions">
					<button className="ghost" onClick={clearChat} disabled={ending}>Clear chat</button>
					{perm === 'default' && <button className="ghost" onClick={async () => setPerm(await Notification.requestPermission())}>Enable notifications</button>}
					<button className="ghost" onClick={endChat} disabled={ending}>Leave</button>
				</div>
			</header>

			<ol className="feed" aria-live="polite">
				{msgs.length === 0 && <li className="empty">No messages yet. Say something.</li>}
				{msgs.map((m) => (
					<li key={m.id} className={m.user_id === me ? 'mine' : 'theirs'}>
						<span className="meta">{who(m.user_id)} · {new Date(m.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
						<div className="bubble">
							{m.reply_to && <blockquote>{byId[m.reply_to] ? snippet(byId[m.reply_to]) : 'Earlier message'}</blockquote>}
							{m.body && <p>{m.body}</p>}
							{m.file_path && <Attachment m={m} />}
						</div>
						<button className="link" onClick={() => setReply(m)}>Reply</button>
					</li>
				))}
				<div ref={endRef} />
			</ol>

			{err && <div className="error" role="alert">{err}</div>}
			{reply && (
				<div className="replybar">
					<span>Replying to {snippet(reply)}</span>
					<button className="link" onClick={() => setReply(null)}>Cancel</button>
				</div>
			)}
			<form className="composer" onSubmit={send}>
				<input ref={fileRef} type="file" hidden onChange={attach} />
				<button type="button" className="ghost" onClick={() => fileRef.current.click()} aria-label="Attach file" disabled={ending}>Attach</button>
				<input value={text} onChange={(e) => setText(e.target.value)} maxLength={2000} placeholder="Write a message" aria-label="Message" disabled={ending} />
				<button type="submit" disabled={ending || !text.trim()}>Send</button>
			</form>
		</div>
	)
}