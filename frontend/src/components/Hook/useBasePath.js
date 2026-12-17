import { useParams } from "react-router-dom";

// Pages live under "/" and under "/room/:roomCode", so links keep you in your room.
export default function useBasePath() {
  const { roomCode } = useParams();
  return roomCode ? `/room/${roomCode}` : "";
}
