/** A write whose answer never came: the connection broke, or a gateway answered in the database's place. It may have been done. */
export class UnansweredError extends Error {}

export const UNANSWERED = "서버의 응답을 받지 못했습니다. 이미 처리됐을 수 있으니 다시 누르기 전에 장부에서 확인해 주세요.";
