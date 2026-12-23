import mongoose from 'mongoose';
const schema = new mongoose.Schema({name:{type:String,required:true,trim:true,maxlength:120},email:{type:String,required:true,trim:true,lowercase:true,maxlength:180},subject:{type:String,trim:true,maxlength:180,default:''},message:{type:String,required:true,trim:true,maxlength:4000},status:{type:String,enum:['new','read','replied','closed'],default:'new'},adminNote:{type:String,default:'',maxlength:1000}}, {timestamps:true});
export default mongoose.model('ContactMessage',schema);
