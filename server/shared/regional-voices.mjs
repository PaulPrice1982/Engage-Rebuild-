// Built-in GPT-Live voices listed in https://developers.openai.com/api/docs/guides/live-conversations#voice-options
export const regionalVoices = [
  ["pearl", "Pearl", "English", "Australian", "Feminine", "Natural"],
  ["quartz", "Quartz", "English", "Australian", "Feminine", "Generated"],
  ["ripple", "Ripple", "English", "Australian", "Masculine", "Natural"],
  ["halo", "Halo", "English", "British", "Feminine", "Natural"],
  ["vesper", "Vesper", "English", "British", "Masculine", "Natural"],
  ["willow", "Willow", "English", "Irish", "Feminine", "Natural"],
  ["stone", "Stone", "English", "Irish", "Masculine", "Natural"],
  ["gleam", "Gleam", "English", "North American", "Feminine", "Natural"],
  ["meridian", "Meridian", "English", "North American", "Masculine", "Natural"],
  ["bossa", "Bossa", "Portuguese", "Brazilian", "Feminine", "Natural"],
  ["tempo", "Tempo", "Portuguese", "Brazilian", "Masculine", "Natural"],
  ["beacon", "Beacon", "English", "Filipino", "Masculine", "Generated"],
  ["delta", "Delta", "English", "Southern U.S.", "Feminine", "Generated"],
  ["cinder", "Cinder", "English", "Southern U.S.", "Masculine", "Generated"],
  ["calandria", "Calandria", "Spanish", "Argentine", "Feminine", "Natural"],
  ["compas", "Compás", "Spanish", "Argentine", "Masculine", "Natural"],
  ["hornero", "Hornero", "Spanish", "Argentine", "Masculine", "Natural"],
  ["luciernaga", "Luciérnaga", "Spanish", "Mexican", "Feminine", "Natural"],
  ["destello", "Destello", "Spanish", "Mexican", "Masculine", "Natural"],
  ["nuri", "Nuri", "German", "", "Feminine", "Natural"],
  ["juni", "Juni", "German", "", "Feminine", "Natural"],
  ["flitz", "Flitz", "German", "", "Masculine", "Natural"],
  ["brise", "Brise", "French", "", "Feminine", "Natural"],
  ["sillage", "Sillage", "French", "", "Masculine", "Natural"],
  ["nira", "Nira", "Hindi", "", "Feminine", "Natural"],
  ["harema", "Harema", "Japanese", "", "Feminine", "Natural"],
  ["shida", "Shida", "Japanese", "", "Masculine", "Natural"],
  ["noeul", "Noeul", "Korean", "", "Feminine", "Natural"]
].map(([value, name, language, region, presentation, source]) => ({
  value, name, language, region, presentation, source,
  // 6.1.1 audit: "Regional" in every label, so the regional Vesper and Willow cannot be mistaken for the old engine's.
  label: [name + ' (Regional)', [language, region].filter(Boolean).join(' · '), presentation, source].join(' · ')
}));

export const REGIONAL_LIVE_MODEL = 'gpt-live-1.1';
export const REGIONAL_LIVE_PROVIDER = 'openai-gpt-live';

export function regionalVoice(value) {
  return regionalVoices.find(voice => voice.value === value);
}

// Legacy records default live_voice_name to Vesper. Only an explicit selection changes call transport.
export function agentRegionalVoice(workspace) {
  return workspace?.live_voice_model === REGIONAL_LIVE_MODEL ? regionalVoice(workspace.live_voice_name) : undefined;
}
