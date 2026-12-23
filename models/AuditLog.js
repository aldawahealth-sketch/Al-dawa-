import mongoose from 'mongoose';
const schema = new mongoose.Schema({actorId:{type:mongoose.Schema.Types.ObjectId,ref:'User',default:null},actorName:{type:String,default:''},actorRole:{type:String,default:''},action:{type:String,required:true},entityType:{type:String,default:''},entityId:{type:String,default:''},details:{type:String,default:'',maxlength:1000},ip:{type:String,default:''},changes:{type:mongoose.Schema.Types.Mixed,default:null}}, {timestamps:true});
schema.index({createdAt:-1});
// سجل التدقيق إلحاقي: لا تعديل ولا حذف من التطبيق
schema.pre(['updateOne','updateMany','findOneAndUpdate','replaceOne','deleteOne','deleteMany','findOneAndDelete'],function(){ throw new Error('AuditLog is append-only'); });
export default mongoose.model('AuditLog',schema);
