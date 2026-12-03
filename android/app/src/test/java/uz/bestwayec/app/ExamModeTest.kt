package uz.bestwayec.app

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ExamModeTest {

    @Test
    fun `isExamPath detects active exam URLs and excludes dashboard`() {
        assertTrue(MainActivity.isExamPath("https://bestwayec.uz/mock/run/attempt-123"))
        assertTrue(MainActivity.isExamPath("https://bestwayec.uz/student/exam/42"))
        assertTrue(MainActivity.isExamPath("https://bestwayec.uz/multilevel/attempt/99"))
        assertTrue(MainActivity.isExamPath("https://bestwayec.uz/runner/abc"))
        assertFalse(MainActivity.isExamPath("https://bestwayec.uz/dashboard"))
        assertFalse(MainActivity.isExamPath("https://bestwayec.uz/?platform=mobile_app"))
        assertFalse(MainActivity.isExamPath(null))
        assertFalse(MainActivity.isExamPath(""))
    }

    @Test
    fun `shouldReloadOnRetry avoids destructive reload during loaded exam`() {
        assertFalse(MainActivity.shouldReloadOnRetry(isExam = true, pageAlreadyLoaded = true))
        assertTrue(MainActivity.shouldReloadOnRetry(isExam = true, pageAlreadyLoaded = false))
        assertTrue(MainActivity.shouldReloadOnRetry(isExam = false, pageAlreadyLoaded = true))
        assertTrue(MainActivity.shouldReloadOnRetry(isExam = false, pageAlreadyLoaded = false))
    }

    @Test
    fun `isTrustedOrigin allows only exact https BestWay hosts`() {
        assertTrue(MainActivity.isTrustedOrigin("https://bestwayec.uz/dashboard"))
        assertTrue(MainActivity.isTrustedOrigin("https://api.bestwayec.uz/v1/health"))
        assertFalse(MainActivity.isTrustedOrigin("http://bestwayec.uz/dashboard"))
        assertFalse(MainActivity.isTrustedOrigin("https://evil.bestwayec.uz.example.com/"))
        assertFalse(MainActivity.isTrustedOrigin("javascript:alert(1)"))
    }
}
