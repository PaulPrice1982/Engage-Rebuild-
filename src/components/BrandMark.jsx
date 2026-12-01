import {cn} from '@/lib/utils';
export default function BrandMark({size='md',inverted=false,className=''}) {
 return <img src={inverted?'/brand/detent-engage-reversed.svg':'/brand/detent-engage.svg'} alt="Detent Engage" className={cn('h-auto object-contain',size==='sm'?'w-[166px]':size==='lg'?'w-[240px]':'w-[192px]',className)}/>;
}
