import {describe,it,expect} from 'vitest';
import {approveUnit,selectiveRecall,recallBenchmark,wrappedYear,PAYWALL_CAPTURE} from './stealFeatures';
const u=(id:string,extra={})=>({id,type:'event' as const,text:id,occurredAt:'2026-06-01',status:'pending' as const,provenance:'test',...extra});
describe('stealFeatures',()=>{
 it('approval gate + selective recall excludes pending/sensitive',()=>{
  const units=[approveUnit(u('a'),'approved'),u('b'),approveUnit(u('c',{sensitive:true}),'approved')];
  expect(selectiveRecall(units,{}).map(x=>x.id)).toEqual(['a']);
  expect(selectiveRecall(units,{allowSensitive:true}).map(x=>x.id)).toEqual(['a','c']);});
 it('benchmark + wrapped',()=>{expect(recallBenchmark(['a','b'],['a','c'])).toEqual({precision:.5,recall:.5,tp:1});
  expect(wrappedYear([approveUnit(u('a'),'approved')],2026).total).toBe(1);});
 it('export never paywalled',()=>{expect(PAYWALL_CAPTURE.neverPaywalled).toContain('export')});
});
