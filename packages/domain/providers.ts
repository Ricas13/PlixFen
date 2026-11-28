import type {Provider} from './catalogue.ts';
export type DesiredPolicy=Readonly<{enabled:boolean;streams:number;libraryIds:readonly string[]}>;
export interface ProviderAdapter {
 readonly provider:Provider;
 discover():Promise<{streamLimit:'verified'|'unknown'|'unsupported';libraries:readonly {id:string;name:string}[]}>;
 createAccount(operationId:string,username:string):Promise<{externalId:string}>;
 applyPolicy(operationId:string,externalId:string,policy:DesiredPolicy):Promise<void>;
 readPolicy(externalId:string):Promise<DesiredPolicy>;
}
