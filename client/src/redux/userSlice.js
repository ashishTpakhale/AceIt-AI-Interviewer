import { createSlice } from "@reduxjs/toolkit";


const userSlice = createSlice({
    name:"user",
    initialState:{
        userData: null,
        status: "checking",
        revision: 0,
    },
    reducers:{
        setUserData:(state,action)=>{
            const next = action.payload || null;
            const status = next ? "authenticated" : "anonymous";
            if (state.status !== status || state.userData?._id !== next?._id) state.revision++;
            state.userData = next;
            state.status = status;
        },
        setSessionUnavailable: (state) => {
            if (state.status === "checking") state.status = "unavailable";
        },
        retrySession: (state) => {
            if (state.status === "unavailable") state.status = "checking";
        },
    }
})

export const {setUserData, setSessionUnavailable, retrySession} = userSlice.actions

export default userSlice.reducer
