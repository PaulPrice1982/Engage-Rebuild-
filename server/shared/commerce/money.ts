// Commerce v0.7: money is held in minor units (pence) as integers everywhere on the server. Display uses the currency
// symbol and two decimals, as the rest of Engage does.
const SYMBOLS:Record<string,string>={GBP:'£',EUR:'€',USD:'$'};
export function formatMoney(minor:number,currency='GBP'){
 const value=(Math.round(Number(minor)||0)/100).toFixed(2);
 const symbol=SYMBOLS[String(currency).toUpperCase()];
 return symbol?symbol+value.replace(/\B(?=(\d{3})+(?!\d))/g,','):value+' '+String(currency).toUpperCase();
}
// Store and payment APIs return decimal strings ("12.50"). Rounded to the nearest minor unit; anything else is refused.
export function toMinor(amount:unknown){
 const text=String(amount??'').trim();
 if(!/^-?\d+(\.\d{1,4})?$/.test(text))throw new Error('Invalid amount');
 return Math.round(Number(text)*100);
}
export const fromMinor=(minor:number)=>(Math.round(minor)/100).toFixed(2);
