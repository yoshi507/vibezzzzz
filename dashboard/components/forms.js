'use client';

import { useState } from 'react';

/** POST a command to /api/command and report the queued state honestly. */
async function queueCommand(type, payload) {
  const res = await fetch('/api/command', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ type, payload }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data.id;
}

function useCommand() {
  const [state, setState] = useState({ status: 'idle', message: '' });
  async function submit(type, payload, queuedMessage) {
    setState({ status: 'sending', message: '' });
    try {
      const id = await queueCommand(type, payload);
      setState({
        status: 'ok',
        message: `${queuedMessage} Queued for the bot (command ${id}). It applies on the bot's next poll.`,
      });
    } catch (err) {
      setState({ status: 'error', message: err.message || 'Something went wrong.' });
    }
  }
  return [state, submit];
}

function Notice({ state }) {
  if (state.status === 'ok') return <div className="notice ok">{state.message}</div>;
  if (state.status === 'error') return <div className="notice error">{state.message}</div>;
  return null;
}

export function SettingsForm({ guildId, settings }) {
  const [state, submit] = useCommand();
  const [prefix, setPrefix] = useState(settings?.prefix ?? '!');
  const [gambling, setGambling] = useState(Boolean(settings?.gambling_enabled));
  const [trivia, setTrivia] = useState(Boolean(settings?.trivia_enabled));
  const [logChannelId, setLogChannelId] = useState(settings?.log_channel_id ?? '');

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        submit(
          'guild_settings',
          {
            guild_id: guildId,
            prefix: prefix.trim(),
            gambling_enabled: gambling,
            trivia_enabled: trivia,
            log_channel_id: logChannelId.trim() || null,
          },
          'Settings saved.'
        );
      }}
    >
      <div className="field">
        <label htmlFor="prefix">Command prefix</label>
        <input
          id="prefix"
          type="text"
          value={prefix}
          maxLength={10}
          required
          onChange={(e) => setPrefix(e.target.value)}
        />
      </div>
      <div className="field">
        <label className="check">
          <input type="checkbox" checked={gambling} onChange={(e) => setGambling(e.target.checked)} />
          Gambling enabled
        </label>
      </div>
      <div className="field">
        <label className="check">
          <input type="checkbox" checked={trivia} onChange={(e) => setTrivia(e.target.checked)} />
          Trivia enabled
        </label>
      </div>
      <div className="field">
        <label htmlFor="log-channel">Log channel ID (leave empty for none)</label>
        <input
          id="log-channel"
          type="text"
          inputMode="numeric"
          value={logChannelId}
          placeholder="123456789012345678"
          onChange={(e) => setLogChannelId(e.target.value)}
        />
      </div>
      <button type="submit" disabled={state.status === 'sending'}>
        {state.status === 'sending' ? 'Queueing…' : 'Save settings'}
      </button>
      <Notice state={state} />
    </form>
  );
}

/**
 * Give vibes to a user. With a fixed guildId (server page) the guild field
 * is hidden; on the admin page the owner types the guild ID.
 */
export function GiveMoneyForm({ guildId = null }) {
  const [state, submit] = useCommand();
  const [guild, setGuild] = useState(guildId ?? '');
  const [userId, setUserId] = useState('');
  const [amount, setAmount] = useState('');

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        submit(
          'give_money',
          { guild_id: guild.trim(), user_id: userId.trim(), amount: Number(amount) },
          'Vibes on their way.'
        );
      }}
    >
      {!guildId && (
        <div className="field">
          <label htmlFor="give-guild">Guild (server) ID</label>
          <input
            id="give-guild"
            type="text"
            inputMode="numeric"
            required
            value={guild}
            onChange={(e) => setGuild(e.target.value)}
          />
        </div>
      )}
      <div className="field">
        <label htmlFor="give-user">User ID</label>
        <input
          id="give-user"
          type="text"
          inputMode="numeric"
          required
          value={userId}
          onChange={(e) => setUserId(e.target.value)}
        />
      </div>
      <div className="field">
        <label htmlFor="give-amount">Amount of vibes</label>
        <input
          id="give-amount"
          type="number"
          min="1"
          step="1"
          required
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
        />
      </div>
      <button type="submit" disabled={state.status === 'sending'}>
        {state.status === 'sending' ? 'Queueing…' : 'Give vibes'}
      </button>
      <Notice state={state} />
    </form>
  );
}

export function PersonalityForm({ personality }) {
  const [state, submit] = useCommand();
  const [text, setText] = useState(personality ?? '');

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        submit('personality', { text: text.trim() }, 'Personality updated.');
      }}
    >
      <div className="field">
        <label htmlFor="personality">AI personality</label>
        <textarea
          id="personality"
          required
          maxLength={2000}
          value={text}
          placeholder="Describe how the bot's AI should talk…"
          onChange={(e) => setText(e.target.value)}
        />
      </div>
      <button type="submit" disabled={state.status === 'sending'}>
        {state.status === 'sending' ? 'Queueing…' : 'Save personality'}
      </button>
      <Notice state={state} />
    </form>
  );
}
