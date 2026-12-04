import { describe, expect, it, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { readSchedule, checkBookings, ScheduleLab } from './ScheduleLab';
import labels from './schedule-words.json';
const start=['AB 1X','CD 1X','AC 1Y','BD 2Y','AD 3X','BC 3Y'];
const solution=['AB 1X','CD 1Y','AC 2X','BD 2Y','AD 3X','BC 3Y'];
afterEach(()=>{cleanup();localStorage.clear()});
describe('three scheduling constraints',()=>{
  it('accepts every equivalent arrangement after relabelling rounds, swapping courts or reversing pairs',()=>{
    for(const rounds of ['123','132','213','231','312','321']){
      for(let mask=0;mask<8;mask++){
        const lines=solution.map((line,i)=>{
          const [pair,slot]=line.split(' ');
          const round=Number(slot[0])-1;
          const court=(mask & (1<<round)) ? (slot[1]==='X'?'Y':'X'):slot[1];
          return (i%2?pair:pair[1]+pair[0])+' '+rounds[round]+court;
        });
        expect(checkBookings(readSchedule(lines),labels.en)).toEqual([]);
      }
    }
  });
  it('identifies conflicts, duplicates and an absent pair after an edit',()=>{
    for(const bad of ['AC 1Y','AC 3Y','CA 3Y','AB 2X']){
      const rows=readSchedule(solution.map((s,i)=>i===2?bad:s));
      const issues=checkBookings(rows,labels.en);
      expect(issues.length).toBeGreaterThan(0);
      if(bad==='AB 2X')expect(issues.some(x=>x.includes(labels.en.missing)&&x.includes('AC'))).toBe(true);
    }
  });
});
for(const locale of Object.keys(labels) as (keyof typeof labels)[]) {
  it('restores only the scoped edited schedule in '+locale,()=>{
    const p={locale,scope:'course:child:lesson:'+locale,initial:start,drafts:[]};
    let v=render(<ScheduleLab {...p}/>);
    const list=screen.getAllByRole('combobox');
    fireEvent.change(list[5],{target:{value:'Y'}});
    fireEvent.change(list[7],{target:{value:'2'}});
    fireEvent.change(list[8],{target:{value:'X'}});
    expect(screen.getByText(labels[locale].pass)).toBeVisible();
    v.unmount();v=render(<ScheduleLab {...p}/>);
    expect(screen.getByText(labels[locale].pass)).toBeVisible();
    v.unmount();render(<ScheduleLab {...p} scope={'separate:'+p.scope}/>);
    expect(screen.queryByText(labels[locale].pass)).toBeNull();
  });
}
