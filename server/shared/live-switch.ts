// ChatGPT Live is on whenever an OpenAI key is configured, unless LIVE_ENGINE=off for the environment (diagnosis only).
export const liveEngineEnabled=(env:any=process.env)=>String(env.LIVE_ENGINE||'').trim().toLowerCase()!=='off'&&!!env.OPENAI_API_KEY;
