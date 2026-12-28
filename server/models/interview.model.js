import mongoose from "mongoose";

const questionsSchema = new mongoose.Schema({
     question: String,
  difficulty: String,
  timeLimit: Number,
  answer: String,
  feedback: String,
  score: { type: Number, default: 0, min: 0, max: 10 },
  confidence: { type: Number, default: 0, min: 0, max: 10 },
  communication: { type: Number, default: 0, min: 0, max: 10 },
  correctness: { type: Number, default: 0, min: 0, max: 10 },
  startedAt: Date,
  receivedAt: Date,
  gradingUntil: Date,
  submittedAt: Date,
})


const interviewSchema = new mongoose.Schema({
    userId:{
        type:mongoose.Schema.Types.ObjectId,
        ref:"User",
        required:true
    },
    role:{
        type:String,
        required:true
    },
    experience:{
        type:String,
        required:true
    },
    mode:{
        type:String,
        enum:["HR" ,"Technical"],
        required:true
    },
    resumeText:{
     type:String
    },
    requestId: String,
    generationState: { type: String, enum: ["pending", "ready"] },
    generationLease: Date,
    generationExpiresAt: { type: Date, expires: 0 },
    questions:[questionsSchema],

    finalScore: { type: Number, default: 0 },

    status: {
      type: String,
      enum: ["Incompleted", "completed"],
      default: "Incompleted",
    }
},{timestamps:true})

interviewSchema.index({ userId: 1, requestId: 1 }, {
    unique: true, partialFilterExpression: { requestId: { $type: "string" } },
});
interviewSchema.index({ userId: 1, createdAt: -1, _id: -1 });

const Interview = mongoose.model("Interview" , interviewSchema)


export default Interview
