// v0.7 accessibility (L2): on phones the section menu is one row that scrolls sideways; on a desktop it is a column. data-more marks which edge has
// sections out of view, so the menu fades there (engage-portal.css), and the current section is scrolled into view.
export function markScrollCue(nav){
 if(!nav)return;
 const left=nav.scrollLeft>2,right=nav.scrollLeft+nav.clientWidth<nav.scrollWidth-2;
 if(left||right){nav.dataset.more=left&&right?'both':left?'left':'right';return;}
 // On a desktop the menu is a column. On a short window (1360x900 with Settings open) the last links sit below the
 // fold, so the column fades at the edge that has more links beyond it, as the phone row does sideways.
 const up=nav.scrollTop>2,down=nav.scrollTop+nav.clientHeight<nav.scrollHeight-2;
 nav.dataset.more=up&&down?'up-down':up?'up':down?'down':'';
}
// Returns true once the current link has been placed in a menu that scrolls, so the caller does it once per page
// and never pulls the menu back while someone is scrolling it.
export function showCurrentSection(nav){
 if(!nav)return false;
 const sideways=nav.scrollWidth>nav.clientWidth+2,downwards=nav.scrollHeight>nav.clientHeight+2;
 const active=nav.querySelector('[aria-current=page]');if(!active)return false;
 // A link inside a closed group (Settings before the workspace loads) has no size yet: try again on the next render.
 const link=active.getBoundingClientRect();if(!(link.right-link.left))return false;
 // Everything fits for now, but links can still arrive (Settings opening, the workspace loading): try again later.
 if(!sideways&&!downwards)return false;
 const box=nav.getBoundingClientRect();
 if(sideways){if(link.left<box.left||link.right>box.right)nav.scrollLeft+=link.left-box.left-16;return true;}
 // A current link below or above the visible part of the column is brought into view with some room around it.
 if(link.bottom>box.bottom)nav.scrollTop+=link.bottom-box.bottom+48;
 else if(link.top<box.top)nav.scrollTop+=link.top-box.top-16;
 return true;
}
