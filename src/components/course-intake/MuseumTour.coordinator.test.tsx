import { expect, it, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, within } from '@testing-library/react';
import { MuseumTour } from './MuseumTour';
import labels from './museum-labels.json';
afterEach(()=>{cleanup();localStorage.clear()});
const cards=[
 {id:'card-key',title:'M-17',paragraphs:['Blue ceramic','Owner unrecorded']},
 {id:'card-bell',title:'B-22',paragraphs:['Small bell','Origin unrecorded']}
];
const values={order:'bell','key-description':'Blue ceramic key','bell-description':'A small bell','key-story':'Opens a cloud','bell-story':'Sings to the rain'};
for (const locale of Object.keys(labels) as (keyof typeof labels)[]){
 it('keeps the reordered tour, both references and the revised fiction available on reopen in '+locale,()=>{
   const props={scope:'synthetic-child-a:'+locale,locale,notice:'Fictional exhibit',cards,values};
   let v=render(<MuseumTour {...props} values={{...values,'bell-story':''}}/>);
   expect(screen.getByRole('button',{name:labels[locale].preview})).toBeDisabled();
   v.rerender(<MuseumTour {...props}/>);
   fireEvent.click(screen.getByRole('button',{name:labels[locale].preview}));
   let stops=screen.getAllByRole('article');
   expect(within(stops[0]).getByText('Origin unrecorded')).toBeVisible();
   expect(within(stops[1]).getByText('Owner unrecorded')).toBeVisible();
   v.rerender(<MuseumTour {...props} values={{...values,order:'key','key-story':'Opens a second cloud'}}/>);
   fireEvent.click(screen.getByRole('button',{name:labels[locale].preview}));
   v.unmount();v=render(<MuseumTour {...props} values={{}}/>);
   stops=screen.getAllByRole('article');
   expect(within(stops[0]).getByText('Opens a second cloud')).toBeVisible();
   expect(within(stops[0]).getByText('Blue ceramic key')).toBeVisible();
   expect(within(stops[1]).getByText('Sings to the rain')).toBeVisible();
   v.unmount();render(<MuseumTour {...props} scope={'child-b:'+locale} values={{}}/>);
   expect(screen.queryByRole('article')).toBeNull();
 });
}
