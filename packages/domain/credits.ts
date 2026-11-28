import {DomainError} from './catalogue.ts';
export type Rate = Readonly<{mode:'fixed';periodUnits:bigint}|{mode:'formula';baseUnits:bigint;includedStreams:number;extraStreamUnits:bigint;libraryUnits:Readonly<Record<string,bigint>>}>;
export function quoteUnits(rate:Rate,streams:number,libraries:readonly string[]):bigint {
 if(!Number.isSafeInteger(streams)||streams<1||new Set(libraries).size!==libraries.length)throw new DomainError('invalid_entitlements');
 if(rate.mode==='fixed'){if(rate.periodUnits<0n)throw new DomainError('invalid_rate');return rate.periodUnits;}
 if(rate.baseUnits<0n||rate.extraStreamUnits<0n||!Number.isSafeInteger(rate.includedStreams)||rate.includedStreams<0)throw new DomainError('invalid_rate');
 let total=rate.baseUnits+BigInt(Math.max(0,streams-rate.includedStreams))*rate.extraStreamUnits;
 for(const library of libraries){const cost=rate.libraryUnits[library];if(!Object.hasOwn(rate.libraryUnits,library)||typeof cost!=='bigint'||cost<0n)throw new DomainError('rate_unconfigured');total+=cost;}return total;
}
export function upgradeDifference(oldUnits:bigint,newUnits:bigint,remainingMs:bigint,periodMs:bigint){if(oldUnits<0n||newUnits<0n||periodMs<=0n||remainingMs<0n||remainingMs>periodMs)throw new DomainError('invalid_period');return {numerator:(newUnits>oldUnits?newUnits-oldUnits:0n)*remainingMs,denominator:periodMs};}
