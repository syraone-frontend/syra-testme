export const getAttemptId = () => sessionStorage.getItem('attempt_id')
export const setAttemptId = (id) => sessionStorage.setItem('attempt_id', id)
// The test id travels with the attempt so the exam page can send the learner
// back to the test start when the attempt is removed (404).
export const getAttemptTestId = () => sessionStorage.getItem('attempt_test_id')
export const setAttemptTestId = (testId) => sessionStorage.setItem('attempt_test_id', testId)
export const clearAttemptId = () => {
  sessionStorage.removeItem('attempt_id')
  sessionStorage.removeItem('attempt_test_id')
}
