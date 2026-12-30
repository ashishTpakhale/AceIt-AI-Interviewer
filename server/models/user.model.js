import mongoose from "mongoose";

const userSchema = new mongoose.Schema({
    name:{
        type:String,
        required:true
    },
    email:{
        type:String,
        unique:true,
        required:true
    },
    firebaseUid:{
        type:String
    },
    credits:{
        type:Number,
        default:100
    },
    creditDebt:{
        type:Number,
        default:0,
        min:0
    }

}, {timestamps:true})

userSchema.index({ firebaseUid: 1 }, {
    unique: true, partialFilterExpression: { firebaseUid: { $type: "string" } },
});
userSchema.index({ email: 1 }, { collation: { locale: "en", strength: 2 }, name: "email_lookup" });

const User = mongoose.model("User" , userSchema)

export default User
