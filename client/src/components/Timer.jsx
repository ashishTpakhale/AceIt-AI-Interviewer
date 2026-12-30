import { buildStyles, CircularProgressbar } from 'react-circular-progressbar';
import 'react-circular-progressbar/dist/styles.css';
function Timer({ timeLeft, totalTime }) {
    const percentage = (timeLeft/totalTime)*100
  return (
    <div className="session-clock" role="timer" aria-label={`${timeLeft} seconds remaining`}>
        <CircularProgressbar
        value={percentage}
        text={`${timeLeft}s`}
        styles={buildStyles({
          textSize: "28px",
          pathColor: timeLeft > 0 && timeLeft <= 10 ? "#a04b27" : "#285640",
          textColor: "#222c26",
          trailColor: "#dce2d8",
        })}
        />
      
    </div>
  )
}

export default Timer
