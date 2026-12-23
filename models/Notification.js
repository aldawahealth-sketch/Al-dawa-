import mongoose from 'mongoose';
const schema=new mongoose.Schema({userId:{type:mongoose.Schema.Types.ObjectId,ref:'User',required:true,index:true},type:{type:String,enum:['critical','result','correction','system','order','review','payment','complaint'],default:'system'},title:{type:String,required:true},message:{type:String,required:true},relatedResult:{type:mongoose.Schema.Types.ObjectId,ref:'TestResult',default:null},relatedOrder:{type:mongoose.Schema.Types.ObjectId,ref:'LabOrder',default:null},readAt:{type:Date,default:null}}, {timestamps:true});
// استعلام الإشعارات الرئيسي: إشعارات مستخدم واحد مرتبة بالأحدث أولًا (منع مسح مجموعي غير مفهرس)
schema.index({ userId: 1, createdAt: -1 });
export default mongoose.model('Notification',schema);
