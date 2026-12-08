// v0.7 accessibility (L2): on phones the section menu is one row that scrolls sideways. data-more marks which edge has
// sections out of view, so the menu fades there (engage-portal.css), and the current section is scrolled into view.
export function markScrollCue(nav){
 if(!nav)return;
 const left=nav.scrollLeft>2,right=nav.scrollLeft+nav.clientWidth<nav.scrollWidth-2;
 nav.dataset.more=left&&right?'both':left?'left':right?'right':'';
}
export function showCurrentSection(nav){
 if(!nav||nav.scrollWidth<=nav.clientWidth+2)return;
 const active=nav.querySelector('[aria-current=page]');if(!active)return;
 const box=nav.getBoundingClientRect(),link=active.getBoundingClientRect();
 if(link.left<box.left||link.right>box.right)nav.scrollLeft+=link.left-box.left-16;
}
