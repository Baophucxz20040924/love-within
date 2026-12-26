import { Schema, model, type Document, type Types } from 'mongoose';
import type { BaccaratScript } from '../services/baccarat.logic.js';
export interface BaccaratRoundDoc extends Document { _id: Types.ObjectId; phase:'betting'|'settled'; activeKey?:string; openAt:Date; lockAt:Date; revealAt:Date; resultAt:Date; endsAt:Date; settledAt:Date|null; seedCommit:string; serverSeed:string; algorithm:string; script:BaccaratScript; }
export const BACCARAT_SECRET_FIELDS='+serverSeed +script';
const schema=new Schema<BaccaratRoundDoc>({phase:{type:String,enum:['betting','settled'],required:true},activeKey:{type:String,unique:true,sparse:true},openAt:{type:Date,required:true},lockAt:{type:Date,required:true},revealAt:{type:Date,required:true},resultAt:{type:Date,required:true},endsAt:{type:Date,required:true},settledAt:{type:Date,default:null},seedCommit:{type:String,required:true},serverSeed:{type:String,required:true,select:false},algorithm:{type:String,required:true},script:{type:Schema.Types.Mixed,required:true,select:false}},{timestamps:true,versionKey:false,minimize:false});
export const BaccaratRound=model<BaccaratRoundDoc>('BaccaratRound',schema);
