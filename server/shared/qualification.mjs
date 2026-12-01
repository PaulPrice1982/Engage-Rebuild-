export const qualificationEligible=q=>q.enabled!==false&&!q.collect_in_form&&q.key!=='handoff_interest';
export function qualificationWeights(questions){
 const eligible=questions.filter(qualificationEligible),explicit=eligible.some(q=>q.qualification_percent!==undefined);
 const total=eligible.reduce((n,q)=>n+Math.max(0,Number(q.score_points)||0),0);
 return Object.fromEntries(questions.map(q=>[q.key,!qualificationEligible(q)?0:explicit?Math.max(0,Number(q.qualification_percent)||0):total?Math.max(0,Number(q.score_points)||0)/total*100:0]));
}
export function percentageQuestions(questions){const weights=qualificationWeights(questions);return questions.map(q=>({...q,qualification_percent:Math.round(weights[q.key]*10000)/10000}));}
