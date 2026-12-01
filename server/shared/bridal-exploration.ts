export function bridalExplorationQuestion(message:string,history:{role:string;content?:string}[]) {
 const recent=history.slice(-8);
 const visitor=[...recent.filter(turn=>turn.role==='visitor').map(turn=>turn.content||''),message].join(' ');
 if(!/\b(?:wedding dress|bridal|gown|silhouette)\b/i.test(visitor))return '';
 const options=[
  {topic:/\b(?:venue|setting|beach|garden|church|barn|outdoor|destination|registry office)\b/i,question:'What kind of setting are you getting married in?'},
  {topic:/\b(?:feel|comfortable|comfort|movement|easy to move)\b/i,question:'How would you like to feel in your dress on the day?'},
  {topic:/\b(?:fitted|fuller|ball gown|a-line|fishtail|silhouette)\b/i,question:'Would you prefer a fitted shape or a fuller skirt?'},
 ];
 const agents=recent.filter(turn=>turn.role==='agent').map(turn=>turn.content||'');
 const exploring=/\b(?:just starting|where to (?:start|begin)|help (?:me|us) (?:choose|decide|narrow)|not sure|don['’]t know|do not know|decid(?:e|ing) between|torn between|still exploring|what (?:would|might) suit)\b/i.test(message);
 const responding=options.some(option=>agents.at(-1)?.includes(option.question)&&option.topic.test(message))&&!message.includes('?');
 if(!exploring&&!responding)return '';
 const asked=agents.join(' ');
 return options.find(option=>!option.topic.test(visitor)&&!asked.includes(option.question))?.question||'';
}
