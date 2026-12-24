import Notification from '../models/Notification.js';
export async function listNotifications(req,res){const notifications=await Notification.find({userId:req.user._id}).sort({createdAt:-1}).limit(100);res.json({notifications,unread:notifications.filter(n=>!n.readAt).length});}
export async function readNotification(req,res){const n=await Notification.findOneAndUpdate({_id:req.params.id,userId:req.user._id},{readAt:new Date()},{new:true});if(!n)return res.status(404).json({message:'الإشعار غير موجود'});res.json({notification:n});}
